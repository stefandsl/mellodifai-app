// @vitest-environment node
import { expect, it, vi } from "vitest";
import { listVideoEdits, readVideoEdit } from "./video-edits";

const mocks = vi.hoisted(() => ({
  runOp: vi.fn(),
  eq: vi.fn(),
  range: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/ops/context", () => ({
  sessionCtx: async () => ({ user_id: "owner" }),
}));
vi.mock("@/lib/ops/run", () => ({ runOp: mocks.runOp }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const query = {
      from: () => query,
      select: () => query,
      eq: mocks.eq,
      range: mocks.range,
      order: () => query,
      throwOnError: async () => ({
        data: Array.from({ length: 11 }, (_, id) => ({ id, status: "done" })),
      }),
    };
    mocks.eq.mockReturnValue(query);
    mocks.range.mockReturnValue(query);
    return query;
  },
}));
it("scopes edit history to the signed-in owner", async () => {
  const page = await listVideoEdits(crypto.randomUUID(), 2);
  expect(mocks.range).toHaveBeenCalledWith(20, 30);
  expect(page?.more).toBe(true);
  expect(page?.jobs).toHaveLength(10);
  expect(mocks.eq).toHaveBeenCalledWith("owner_id", "owner");
});
it("refuses a status for another stage", async () => {
  mocks.runOp.mockResolvedValue({
    ok: true,
    data: { job: { stage: "render_master", status: "running" } },
  });
  await expect(readVideoEdit(crypto.randomUUID())).rejects.toMatchObject({
    message: "Unavailable",
  });
});
it("gives the owner the timed range error", async () => {
  mocks.runOp.mockResolvedValue({
    ok: true,
    data: {
      job: {
        stage: "video_edit",
        status: "failed",
        error: "Choose a range within the song's timed lyric lines.",
      },
    },
  });
  expect(await readVideoEdit(crypto.randomUUID())).toMatchObject({
    reason: "invalidRange",
  });
});

it.each(["edit_no_history", "edit_no_undo", "edit_no_redo"])(
  "passes %s through to the localized edit view",
  async (error) => {
    mocks.runOp.mockResolvedValue({
      ok: true,
      data: { job: { stage: "video_edit", status: "failed", error } },
    });
    expect(await readVideoEdit(crypto.randomUUID())).toMatchObject({
      reason: error,
    });
  },
);
