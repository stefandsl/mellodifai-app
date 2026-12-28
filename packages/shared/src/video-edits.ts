import { z } from "zod";
import { parseLyricTiming } from "./rewrite.js";

import { captionStyle, timelineHistory } from "./timeline.js";

export { captionStyle } from "./timeline.js";

import { source, validPresetRange, videoEffects } from "./video-effects.js";

const historyInput = z.strictObject({
  version_id: z.uuid(),
  source_render_id: z.uuid(),
});
export const historyOperations = [
  "video_render",
  "video_check",
  "video_undo",
  "video_redo",
] as const;
export function isHistoryOperation(operation: string) {
  return historyOperations.some((name) => name === operation);
}
export const videoEditInputs = {
  video_render: historyInput,
  video_check: historyInput,
  video_undo: historyInput,
  video_redo: historyInput,
  video_timeline: z.strictObject({
    ...source,
    history: timelineHistory.safeExtend({ fingerprint: z.string().min(1) }),
  }),
  video_captions: z.strictObject({
    ...source,
    style: captionStyle,
  }),
  ...videoEffects,
  video_preset: videoEffects.video_preset.refine(validPresetRange),
  video_short: z
    .strictObject({
      ...source,
      platform: z.enum(["shorts", "reels", "tiktok"]).optional(),
      layout: z.enum(["blur", "crop"]).optional(),
      style: z.union([captionStyle, z.literal("none")]).optional(),
      first_line: z.number().int().positive(),
      last_line: z.number().int().positive(),
    })
    .refine((v) => v.last_line >= v.first_line),
  video_export_interchange: z.strictObject({
    ...source,
    format: z.enum(["fcpxml", "xmeml"]),
  }),
};
export type VideoEdit = {
  [K in keyof typeof videoEditInputs]: { operation: K } & z.infer<
    (typeof videoEditInputs)[K]
  >;
}[keyof typeof videoEditInputs];

export function timedWords(raw: unknown) {
  return (parseLyricTiming(raw)?.lines ?? []).map((line) => {
    if (line.words?.length)
      return line.words.map((w) => ({
        text: w.word,
        startSec: w.start,
        endSec: w.end,
      }));
    const tokens = line.text.trim().split(/\s+/u).filter(Boolean);
    return tokens.map((text, i) => ({
      text,
      startSec: line.start + ((line.end - line.start) * i) / tokens.length,
      endSec: line.start + ((line.end - line.start) * (i + 1)) / tokens.length,
    }));
  });
}

// The editor uses inclusive word indices. Studio line numbers start at one.
export function lyricWordRange(
  lines: readonly (readonly unknown[])[],
  first: number,
  last: number,
) {
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 1 ||
    last < first ||
    last > lines.length ||
    !lines[first - 1]?.length ||
    !lines[last - 1]?.length
  )
    return null;
  return {
    fromIndex: lines.slice(0, first - 1).flat().length,
    toIndex: lines.slice(0, last).flat().length - 1,
  };
}
