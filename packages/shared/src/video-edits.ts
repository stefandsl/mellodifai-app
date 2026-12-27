import { z } from "zod";
import { parseLyricTiming } from "./rewrite.js";

import { captionStyle, timelineHistory } from "./timeline.js";

export { captionStyle } from "./timeline.js";

const version_id = z.string().uuid();
const label = z.string().trim().min(1).max(200);
const source = { version_id, source_render_id: version_id.optional() };
export const videoEditInputs = {
  video_timeline: z.strictObject({ ...source, history: timelineHistory }),
  video_captions: z.strictObject({
    ...source,
    style: captionStyle,
  }),
  video_reframe: z.strictObject({
    ...source,
    aspect: z.enum(["16:9", "9:16", "1:1", "4:5"]),
    fit: z.enum(["blur", "fill"]),
  }),
  video_loudness: z.strictObject({
    ...source,
    lufs: z.number().min(-30).max(-9).default(-14),
  }),
  video_target: z.strictObject({
    ...source,
    platform: z.enum(["shorts", "reels", "tiktok", "youtube"]),
  }),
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
  video_preset: z
    .strictObject({
      ...source,
      preset: z.enum([
        "push-in",
        "pull-back",
        "punch-in",
        "hook-title",
        "name-tag",
        "hook-card",
        "end-card",
      ]),
      from_sec: z.number().nonnegative(),
      to_sec: z.number().positive(),
      text: label.optional(),
      name: label.optional(),
      role: label.optional(),
      handle: label.optional(),
      cta: label.optional(),
    })
    .refine((v) => v.to_sec > v.from_sec),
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
