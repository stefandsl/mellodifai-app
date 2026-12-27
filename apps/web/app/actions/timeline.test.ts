// @vitest-environment node
import { expect, it, vi } from "vitest";
import { timelineDraft } from "@/lib/studio/timeline";
import { exportTimeline, updateTimeline } from "./timeline";

const mocks = vi.hoisted(() => ({ call: vi.fn(), measure: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/db/ops-client", () => ({ callOps: mocks.call }));
vi.mock("@/lib/ops/context", () => ({
  sessionCtx: async () => ({ remote: false }),
}));
vi.mock("@/lib/run-action", () => ({ runAction: vi.fn() }));
vi.mock("@mellodifai/shared/edit-download", () => ({
  previewMetadata: mocks.measure,
}));
const version = crypto.randomUUID(),
  source = crypto.randomUUID();
const row = {
  source,
  bound_source: source,
  revision: 0,
  job: null,
  timing: null,
  project: version,
  lang: "en",
  path: "video.mp4",
  history: null,
};
it("uses the measured duration for the first operation and rejects forged or stale metadata", async () => {
  mocks.call.mockResolvedValue({ ok: true, data: row });
  mocks.measure.mockResolvedValue({ duration: 1000, fingerprint: "current" });
  await expect(
    updateTimeline(version, source, 0, "current", {
      type: "split",
      index: 0,
      at: 1500,
    }),
  ).rejects.toMatchObject({ message: "Invalid split" });
  await expect(
    updateTimeline(version, source, 0, "stale", { type: "delete", index: 0 }),
  ).rejects.toMatchObject({ message: "Draft changed" });
  await updateTimeline(version, source, 0, "current", {
    type: "split",
    index: 0,
    at: 500,
  });
  expect(mocks.call).toHaveBeenLastCalledWith("timeline_draft", [
    expect.anything(),
    version,
    0,
    source,
    expect.objectContaining({ duration: 1000, fingerprint: "current" }),
  ]);
  mocks.measure.mockRejectedValue(Error());
  await expect(
    updateTimeline(version, source, 0, "", { type: "delete", index: 0 }),
  ).rejects.toMatchObject({ message: "Draft changed" });
});
it.each([
  { source: crypto.randomUUID(), fingerprint: "old", duration: 2000 },
  { source, fingerprint: "replacement", duration: 2000 },
  { source, fingerprint: "old", duration: 1000 },
])(
  "starts fresh and blocks stale export after replacement %j",
  async (meta) => {
    mocks.call.mockResolvedValue({
      ok: true,
      data: {
        ...row,
        source: meta.source,
        history: {
          duration: 2000,
          fingerprint: "old",
          operations: [],
          cursor: 0,
        },
      },
    });
    mocks.measure.mockResolvedValue(meta);
    expect(await timelineDraft(version)).toMatchObject({
      changed: true,
      history: null,
    });
    await expect(exportTimeline(version, 0)).rejects.toMatchObject({
      message: "Draft changed",
    });
  },
);
