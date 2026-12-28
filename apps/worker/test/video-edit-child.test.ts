import { type TimelineOp, timelineState } from "@mellodifai/shared";
import { expect, it, vi } from "vitest";
import { renderEdit } from "../src/video-edit/child.js";

const fixture = vi.hoisted(() => ({
  operation: "video_short",
  style: "none",
  platform: "tiktok",
}));
let cuts: ReturnType<typeof timelineState> | undefined;
const exportFile = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: exportFile,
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
  readFile: async (name: string) =>
    name === "media-id.json"
      ? JSON.stringify("asset")
      : JSON.stringify({
          input: "fixture.mp4",
          edit: fixture,
          timelineCuts: cuts && { ...cuts, sourceDurationMs: 10000 },
          range: { fromIndex: 0, toIndex: 0 },
          lines: [],
        }),
  copyFile: vi.fn(),
  stat: async () => ({ size: 1 }),
  writeFile: vi.fn(),
  unlink: vi.fn(),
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
    ref: { durationSec: 10, video: { width: 1280, height: 720, fps: 30 } },
  }),
  checkCuts: vi.fn(async () => ({ flagged: 1 })),
  undoLastDocOp: async () => ({ undone: false }),
  redoDocOp: async () => ({ redone: false }),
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

it("exports every timeline effect through the E2 verbs in history order", async () => {
  const names = [
    "push-in",
    "pull-back",
    "punch-in",
    "hook-title",
    "name-tag",
    "hook-card",
    "end-card",
  ] as const;
  const operations: TimelineOp[] = [
    { type: "trim", index: 0, start: 1000, end: 4000 },
    ...names.map((preset) => ({
      type: "preset" as const,
      preset,
      from_sec: 2,
      to_sec: 3,
      text: preset.startsWith("hook-") ? "Hello" : undefined,
      name: preset === "end-card" || preset === "name-tag" ? "Name" : undefined,
    })),
    { type: "preset", preset: "push-in", from_sec: 4, to_sec: 5 },
    { type: "reframe", aspect: "1:1", fit: "fill" },
    { type: "loudness", lufs: -18 },
    { type: "target", platform: "youtube" },
  ];
  cuts = timelineState({
    duration: 5000,
    operations,
    cursor: operations.length,
  });
  fixture.operation = "video_timeline";
  apply.mockClear();
  try {
    await renderEdit();
    expect(apply.mock.calls.flatMap(([verbs]) => verbs).slice(1)).toEqual([
      ...names.map((preset) =>
        expect.objectContaining({
          verb: "apply_preset",
          preset,
          fromSec: preset === "end-card" ? 3 : 1,
          toSec: preset === "end-card" ? 4 : 2,
          text: preset.startsWith("hook-") ? "Hello" : undefined,
          name:
            preset === "end-card" || preset === "name-tag" ? "Name" : undefined,
        }),
      ),
      { verb: "reframe", aspect: "1:1", fit: "cover" },
      { verb: "set_loudness", targetLufs: -18 },
      { verb: "set_target", target: "youtube" },
    ]);
  } finally {
    cuts = undefined;
    fixture.operation = "video_short";
  }
});

it("waits for both interchange writers and propagates an export failure", async () => {
  const started = deferred();
  const writers: ((err: Error | null) => void)[] = [];
  exportFile.mockImplementation((_node, _args, _opts, done) => {
    writers.push(done);
    if (writers.length === 2) started.resolve();
  });
  const edit = {
    ...fixture,
    operation: "video_export_interchange",
    format: "fcpxml",
  };
  Object.assign(fixture, edit);
  const settled = vi.fn();
  const result = renderEdit().then(
    () => settled("done"),
    (err) => settled(err.message),
  );
  try {
    await started.promise;
    writers[0]?.(new Error("Export failed"));
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).not.toHaveBeenCalled();
    writers[1]?.(null);
    await result;
    expect(settled).toHaveBeenCalledWith("Export failed");
  } finally {
    fixture.operation = "video_short";
    Reflect.deleteProperty(fixture, "format");
  }
});

it("checks stored cuts with the private source and reports flagged audio", async () => {
  const { checkCuts } = await import("@makemyclip/editor");
  const original = process.send;
  const send = vi.fn();
  process.send = send;
  fixture.operation = "video_check";
  try {
    await renderEdit();
    expect(checkCuts).toHaveBeenCalledWith(
      undefined,
      new Map([
        [
          "asset",
          {
            path: "fixture.mp4",
            hasAudio: false,
            hasVideo: true,
            durationSec: 10,
          },
        ],
      ]),
    );
    expect(send).toHaveBeenCalledWith({ warning: "cutAudio" });
  } finally {
    fixture.operation = "video_short";
    if (original) process.send = original;
    else delete process.send;
  }
});

it.each([
  ["video_undo", "edit_no_undo"],
  ["video_redo", "edit_no_redo"],
])("returns a code for empty %s", async (operation, code) => {
  fixture.operation = operation;
  try {
    await expect(renderEdit()).rejects.toThrow(code);
  } finally {
    fixture.operation = "video_short";
  }
});
