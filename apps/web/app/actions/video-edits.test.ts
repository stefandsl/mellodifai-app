// @vitest-environment node
import { expect, it, vi } from "vitest";
import { listVideoEdits, readVideoEdit } from "./video-edits";

const mocks = vi.hoisted(() => ({ runOp: vi.fn(), eq: vi.fn() }));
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
      order: () => query,
      throwOnError: async () => ({ data: [] }),
    };
    mocks.eq.mockReturnValue(query);
    return query;
  },
}));
it("scopes edit history to the signed-in owner", async () => {
  await listVideoEdits(crypto.randomUUID());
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
