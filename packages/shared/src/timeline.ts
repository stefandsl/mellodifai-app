import { z } from "zod";
import { validPresetRange, videoEffects } from "./video-effects.js";
export const captionStyle = z.enum([
  "bold-yellow",
  "clean-box",
  "one-word",
  "sentence-highlight",
  "word-box",
  "word-highlight",
]);

const ms = z.int().nonnegative();
export const timelineOp = z.discriminatedUnion("type", [
  videoEffects.video_preset
    .omit({ version_id: true, source_render_id: true })
    .extend({ type: z.literal("preset") })
    .refine(validPresetRange),
  videoEffects.video_target
    .omit({ version_id: true, source_render_id: true })
    .extend({ type: z.literal("target") }),
  videoEffects.video_loudness
    .omit({ version_id: true, source_render_id: true })
    .extend({ type: z.literal("loudness") }),
  videoEffects.video_reframe
    .omit({ version_id: true, source_render_id: true })
    .extend({ type: z.literal("reframe") }),
  z.object({ type: z.literal("split"), index: ms, at: ms }),
  z.object({ type: z.literal("trim"), index: ms, start: ms, end: ms }),
  z.object({ type: z.literal("delete"), index: ms }),
  z.object({ type: z.literal("captions"), style: captionStyle.nullable() }),
  z.object({
    type: z.literal("short"),
    start: ms,
    end: ms,
    layout: z.enum(["blur", "crop"]),
    platform: z.enum(["shorts", "reels", "tiktok"]),
  }),
]);
export type TimelineOp = z.infer<typeof timelineOp>;
export const timelineHistory = z
  .object({
    duration: ms.positive(),
    fingerprint: z.string().optional(),
    operations: z.array(timelineOp).max(500),
    cursor: ms,
  })
  .refine((h) => h.cursor <= h.operations.length);
export type TimelineHistory = z.infer<typeof timelineHistory>;
type Segment = { start: number; end: number };
export function timelineState(history: TimelineHistory) {
  const { duration, operations, cursor } = timelineHistory.parse(history);
  let segments: Segment[] = [{ start: 0, end: duration }];
  let style: z.infer<typeof captionStyle> | null = null;
  let short: Extract<TimelineOp, { type: "short" }> | null = null;
  const effects: Extract<
    TimelineOp,
    { type: "preset" | "target" | "reframe" | "loudness" | "short" }
  >[] = [];
  for (const op of operations.slice(0, cursor)) {
    if (
      op.type === "preset" ||
      op.type === "target" ||
      op.type === "loudness" ||
      op.type === "reframe"
    ) {
      effects.push(op);
      continue;
    }
    if (op.type === "captions") {
      style = op.style;
      continue;
    }
    if (op.type === "short") {
      if (op.start >= op.end || op.end > duration)
        throw Error("Invalid lyric range");
      segments = segments
        .map((s) => ({
          start: Math.max(s.start, op.start),
          end: Math.min(s.end, op.end),
        }))
        .filter((s) => s.start < s.end);
      if (!segments.length) throw Error("Empty lyric range");
      short = op;
      effects.push(op);
      continue;
    }
    const s = segments[op.index];
    if (!s) throw Error("Invalid clip");
    if (op.type === "split") {
      if (op.at <= s.start || op.at >= s.end) throw Error("Invalid split");
      segments.splice(
        op.index,
        1,
        { start: s.start, end: op.at },
        { start: op.at, end: s.end },
      );
    } else if (op.type === "trim") {
      if (op.start < s.start || op.end > s.end || op.start >= op.end)
        throw Error("Invalid trim");
      segments[op.index] = { start: op.start, end: op.end };
    } else segments.splice(op.index, 1);
  }
  return {
    segments,
    effects,
    style,
    short,
    length: segments.reduce((n, s) => n + s.end - s.start, 0),
  };
}
export function changeTimeline(
  h: TimelineHistory,
  change: TimelineOp | "undo" | "redo",
): TimelineHistory {
  const next =
    change === "undo" || change === "redo"
      ? { ...h, cursor: h.cursor + (change === "undo" ? -1 : 1) }
      : {
          ...h,
          operations: [...h.operations.slice(0, h.cursor), change],
          cursor: h.cursor + 1,
        };
  timelineState(next);
  return next;
}
// At a join the first frame of the following segment owns the playhead.
export function locateTime(segments: Segment[], time: number) {
  let offset = 0;
  for (const [index, s] of segments.entries()) {
    const length = s.end - s.start;
    if (time < offset + length || index === segments.length - 1)
      return {
        index,
        offset,
        source: s.start + Math.max(0, Math.min(length, time - offset)),
      };
    offset += length;
  }
  return null;
}
