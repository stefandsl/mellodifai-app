import { z } from "zod";
import { sample } from "./audio-range";
import { define, JobsResult } from "./base";

export const motionRange = define(
  "motion_range_regenerate",
  z
    .object({
      version_id: z.uuid(),
      take_id: z.uuid(),
      start_sample: sample,
      end_sample: sample,
      section: z.string().trim().min(1).max(5000),
      prompt: z.string().trim().min(1).max(2000),
      lines: z.array(z.number().int().min(0).max(2000)).max(500),
    })
    .refine((v) => v.end_sample > v.start_sample),
  ({ version_id, ...range }) => [version_id, range],
  JobsResult.extend({ edit_id: z.uuid() }),
);
