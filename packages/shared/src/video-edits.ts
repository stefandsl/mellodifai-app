import { z } from "zod";

const version_id = z.string().uuid();
const label = z.string().trim().min(1).max(200);
const source = { version_id, source_render_id: version_id.optional() };
export const videoEditInputs = {
  video_captions: z.strictObject({
    ...source,
    style: z.enum([
      "bold-yellow",
      "clean-box",
      "one-word",
      "sentence-highlight",
      "word-box",
      "word-highlight",
    ]),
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
