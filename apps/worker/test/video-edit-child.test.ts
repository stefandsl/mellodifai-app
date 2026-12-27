import { expect, it, vi } from "vitest";
import { renderEdit } from "../src/video-edit/child.js";

const fixture = vi.hoisted(() => ({
  operation: "video_short",
  style: "none",
  platform: "tiktok",
}));
const apply = vi.hoisted(() =>
  vi.fn(async (verbs: { verb: string }[]) => ({
    warnings: verbs.some((v) => v.verb === "set_target")
      ? [
          "The timeline runs 1:01:00; TikTok takes uploads up to 60 minutes.",
          "The sources were recorded at 24, 30 fps; YouTube asks for the recorded frame rate.",
          "Unexpected editor diagnostic",
        ]
      : [],
  })),
);
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  readFile: async () =>
    JSON.stringify({
      input: "fixture.mp4",
      edit: fixture,
      range: { fromIndex: 0, toIndex: 0 },
      lines: [],
    }),
  stat: async () => ({ size: 1 }),
}));
const ffmpeg = vi.hoisted(() => ({
  run: vi.fn(),
  timestamp: vi.fn(() => "out_time_us=5000000\n"),
}));
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  existsSync: () => true,
  readFileSync: ffmpeg.timestamp,
}));
vi.mock("@makemyclip/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@makemyclip/editor")>()),
  ingest: async () => ({
    mediaId: "source",
    ref: { video: { width: 1280, height: 720, fps: 30 } },
  }),
  appendOp: vi.fn(),
  writeComposition: vi.fn(),
  applyVerbs: apply,
  readComposition: vi.fn(),
  buildMediaMap: vi.fn(),
  compileTimeline: () => ({ steps: [{ args: [] }], durationSec: 10 }),
  runPlan: ffmpeg.run,
}));
it("omits both caption passes for a Short with no captions and reports TikTok's duration warning", async () => {
  const send = vi.fn();
  const original = process.send;
  process.send = send;
  try {
    await renderEdit();
    expect(apply.mock.calls.flatMap(([verbs]) => verbs)).toContainEqual(
      expect.objectContaining({ verb: "make_short", captions: false }),
    );
    expect(apply.mock.calls.flatMap(([verbs]) => verbs)).not.toContainEqual(
      expect.objectContaining({ verb: "caption_speech" }),
    );
    expect(send).toHaveBeenCalledWith({ warning: "tiktokDuration" });
    expect(send).toHaveBeenCalledWith({ warning: "targetWarning" });
    expect(send).toHaveBeenCalledWith({ warning: "targetFps" });
  } finally {
    if (original) process.send = original;
    else delete process.send;
  }
});

it("reports encoded time before FFmpeg has finished", async () => {
  vi.useFakeTimers();
  const original = process.send;
  const send = vi.fn();
  process.send = send;
  const started = deferred();
  const complete = deferred();
  ffmpeg.run.mockImplementationOnce(() => {
    started.resolve();
    return complete.promise;
  });
  const rendering = renderEdit();
  try {
    await started.promise;
    await vi.advanceTimersByTimeAsync(500);
    expect(send).toHaveBeenCalledWith({ progress: 46 });
  } finally {
    complete.resolve();
    await rendering;
    if (original) process.send = original;
    else delete process.send;
    vi.useRealTimers();
  }
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
