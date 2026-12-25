import { z } from "zod";

const version_id = z.string().uuid();
const label = z.string().trim().min(1).max(200);
export const videoEditInputs = {
  video_captions: z.strictObject({
    version_id,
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
    version_id,
    aspect: z.enum(["16:9", "9:16", "1:1", "4:5"]),
    fit: z.enum(["blur", "fill"]),
  }),
  video_loudness: z.strictObject({
    version_id,
    lufs: z.number().min(-30).max(-9).default(-14),
  }),
  video_target: z.strictObject({
    version_id,
    platform: z.enum(["shorts", "reels", "tiktok", "youtube"]),
  }),
  video_short: z
    .strictObject({
      version_id,
      first_line: z.number().int().positive(),
      last_line: z.number().int().positive(),
    })
    .refine((v) => v.last_line >= v.first_line),
  video_preset: z
    .strictObject({
      version_id,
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
    version_id,
    format: z.enum(["fcpxml", "xmeml"]),
  }),
};
export type VideoEdit = {
  [K in keyof typeof videoEditInputs]: { operation: K } & z.infer<
    (typeof videoEditInputs)[K]
  >;
}[keyof typeof videoEditInputs];
