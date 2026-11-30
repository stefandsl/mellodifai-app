import { KIE_CREDITS } from "@mellodifai/shared";
import { z } from "zod";
import { define, JobsResult } from "./base";

const sample = z
  .number()
  .int()
  .min(0)
  .max(48000 * 3600);
const input = z
  .object({
    version_id: z.string().uuid(),
    take_id: z.string().uuid(),
    engine: z.enum(["kie", "ace-step"]),
    start_sample: sample,
    end_sample: sample,
    duration_samples: sample.positive(),
    lines: z.array(z.number().int().min(0).max(2000)).max(500),
    section: z.string().trim().min(1).max(5000),
    full: z.string().max(5000),
    accepted_credits: z
      .number()
      .int()
      .nonnegative()
      .describe(
        `Confirm the credit quote: Cloud (kie) costs ${KIE_CREDITS.replace} credits, Local (ace-step) costs 0.`,
      ),
  })
  .refine(
    (v) =>
      v.start_sample < v.end_sample &&
      v.end_sample <= v.duration_samples &&
      v.accepted_credits === (v.engine === "kie" ? KIE_CREDITS.replace : 0),
  );
export const audioRange = define(
  "audio_range_regenerate",
  input,
  ({ version_id, ...range }) => [version_id, range],
  JobsResult.extend({ edit_id: z.string().uuid() }),
  "spend",
  true,
);
