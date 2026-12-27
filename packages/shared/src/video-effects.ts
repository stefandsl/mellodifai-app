import { z } from "zod";

const version_id = z.string().uuid();
const label = z.string().trim().min(1).max(200);
export const source = { version_id, source_render_id: version_id.optional() };
export const videoEffects = {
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
  video_preset: z.strictObject({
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
  }),
};
export const validPresetRange = (v: { from_sec: number; to_sec: number }) =>
  v.to_sec > v.from_sec;
