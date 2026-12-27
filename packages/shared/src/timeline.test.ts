import { expect, it } from "vitest";
import {
  changeTimeline,
  locateTime,
  type TimelineHistory,
  type TimelineOp,
  timelineState,
} from "./timeline.js";

import { videoEditInputs } from "./video-edits.js";

it.each([undefined, ""])(
  "requires a fingerprint for timeline exports (%j)",
  (fingerprint) => {
    const params = {
      version_id: crypto.randomUUID(),
      history: { ...source, fingerprint },
    };
    expect(videoEditInputs.video_timeline.safeParse(params).success).toBe(
      false,
    );
    expect(
      videoEditInputs.video_timeline.safeParse({
        ...params,
        history: { ...source, fingerprint: "current" },
      }).success,
    ).toBe(true);
  },
);

const source: TimelineHistory = { duration: 6000, cursor: 0, operations: [] };
it("ripples cuts and maps the join to the next surviving source frame", () => {
  const split = changeTimeline(source, { type: "split", index: 0, at: 3000 });
  const trim = changeTimeline(split, {
    type: "trim",
    index: 1,
    start: 4100,
    end: 5000,
  });
  const state = timelineState(trim);
  expect(state.length).toBe(3900);
  expect(locateTime(state.segments, 2999)?.source).toBe(2999);
  expect(locateTime(state.segments, 3000)?.source).toBe(4100);
  expect(locateTime(state.segments, 9000)?.source).toBe(5000);
  const deleted = changeTimeline(trim, { type: "delete", index: 0 });
  expect(timelineState(deleted).length).toBe(900);
  const restored = changeTimeline(JSON.parse(JSON.stringify(deleted)), "undo");
  expect(timelineState(restored)).toEqual(state);
  expect(changeTimeline(restored, "redo")).toEqual(deleted);
  const fork = changeTimeline(restored, {
    type: "captions",
    style: "word-box",
  });
  expect(() => changeTimeline(fork, "redo")).toThrow();
  expect(
    timelineState(
      changeTimeline(fork, {
        type: "short",
        start: 2000,
        end: 4500,
        layout: "blur",
        platform: "reels",
      }),
    ).length,
  ).toBe(1400);
});
it.each<TimelineOp>([
  { type: "split", index: 0, at: 0 },
  { type: "split", index: 0, at: 6000 },
  { type: "preset", preset: "push-in", from_sec: 2, to_sec: 1 },
  { type: "split", index: 0, at: 6001 },
  { type: "short", start: 0, end: 6001, layout: "blur", platform: "reels" },
  { type: "trim", index: 0, start: 400, end: 400 },
  { type: "trim", index: 0, start: 100, end: 6100 },
  { type: "delete", index: 1 },
])("rejects out-of-bounds %j", (op) => {
  expect(() => changeTimeline(source, op)).toThrow();
});
it("handles an empty edit and refuses undo before the initial state", () => {
  expect(() => changeTimeline(source, "undo")).toThrow();
  expect(
    locateTime(
      timelineState(changeTimeline(source, { type: "delete", index: 0 }))
        .segments,
      0,
    ),
  ).toBeNull();
});

it.each<TimelineOp>([
  ...(
    [
      "push-in",
      "pull-back",
      "punch-in",
      "hook-title",
      "name-tag",
      "hook-card",
      "end-card",
    ] as const
  ).map((preset) => ({
    type: "preset" as const,
    preset,
    from_sec: 0,
    to_sec: 2,
  })),
  { type: "target", platform: "youtube" },
  { type: "loudness", lufs: -18 },
  { type: "reframe", aspect: "4:5", fit: "fill" },
])("restores %j through undo and redo", (op) => {
  const applied = changeTimeline(source, op);
  const undone = changeTimeline(applied, "undo");
  expect(timelineState(undone).effects).toEqual([]);
  expect(timelineState(changeTimeline(undone, "redo")).effects).toEqual([op]);
});
