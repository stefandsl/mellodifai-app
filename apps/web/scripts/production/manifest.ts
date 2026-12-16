import { z } from "zod";
import { keySchema, localeSchema } from "../../lib/production/model";

const file = z.string().trim().min(1);
const title = z.string().trim().min(1).max(240);
const recording = z
  .object({
    id: keySchema,
    title,
    video: file.optional(),
    audio: file.optional(),
    short: file.optional(),
    cover: file.optional(),
    timing: file.optional(),
    story: file.optional(),
    captions: file.optional(),
    beats: file.optional(),
    uploadLog: file.optional(),
    releaseTitle: title.optional(),
    film: z.object({ board: file, root: file }).strict().optional(),
    motion: z
      .object({
        root: file,
        language: z.string().regex(/^[A-Z]{2}[0-9]?$/u),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => v.video || v.audio, "A recording needs media")
  .refine(
    (v) => !v.motion || (v.video && v.audio && v.timing && !v.film),
    "Motion templates require video, audio and timed lyrics",
  )
  .refine(
    (v) => !v.story || (v.timing && !v.motion && !v.film),
    "Editable scene sheets require word timing and a standalone recording",
  )
  .refine(
    (v) => !(v.timing && v.captions),
    "Use one timing source per recording",
  );
const sample = z
  .object({
    // Zero-based index in the first recording's timed text. Stored as a stable line id.
    index: z.number().int().min(0),
    files: z.array(file).min(1).max(100),
  })
  .strict();
const edition = z
  .object({
    id: keySchema,
    title,
    locale: localeSchema,
    region: title.optional(),
    thumbnailScene: z.number().int().nonnegative().optional(),
    timeZone: z
      .string()
      .refine((value) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: value });
          return true;
        } catch {
          return false;
        }
      })
      .optional(),
    template: z.string().default(""),
    lyrics: file.optional(),
    style: file.optional(),
    credits: z.string().max(1000).optional(),
    samples: z.array(sample).optional(),
    resultId: z.string().optional(),
    recordings: z.array(recording).max(26).default([]),
  })
  .strict();
export const manifestSchema = z
  .object({
    schema: z.literal(1),
    weekly: file.optional(),
    families: z
      .array(
        z
          .object({
            id: keySchema,
            title,
            concept: z.string().max(1500),
            editions: z.array(edition).min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .superRefine((value, ctx) => {
    const unique = (list: { id: string }[], kind: string) => {
      const seen = new Set<string>();
      for (const entry of list) {
        if (seen.has(entry.id) || Object.hasOwn(Object.prototype, entry.id))
          ctx.addIssue({
            code: "custom",
            message: `Invalid or duplicate ${kind} id`,
          });
        seen.add(entry.id);
      }
    };
    unique(value.families, "family");
    const editions = value.families.flatMap((f) => f.editions);
    unique(editions, "edition");
    for (const e of editions) unique(e.recordings, "recording");
  });
export type InputEdition = z.infer<typeof edition>;
export type InputRecording = z.infer<typeof recording>;
