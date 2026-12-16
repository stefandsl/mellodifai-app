import { z } from "zod";
import { keySchema, type Scene } from "./model";

const card = z
  .object({
    id: keySchema,
    start: z.number().finite().nonnegative(),
    end: z.number().finite().positive(),
    label: z.string().max(800),
    direction: z.string().max(1200).optional(),
    lineId: keySchema.optional(),
    wordId: keySchema.optional(),
  })
  .strict()
  .refine(
    (c) => Boolean(c.lineId) === Boolean(c.wordId),
    "A caption needs both anchors",
  );

export const sceneSheetSchema = z
  .object({
    schema: z.literal(1),
    cards: z.array(card).min(1).max(4000),
  })
  .strict();

// Portable scene sheets must not include source paths, provider data or media URLs.
export function sceneSheet(scenes: Scene[]) {
  return {
    schema: 1 as const,
    cards: scenes.map(
      ({ id, start, end, label, direction, lineId, wordId }) => ({
        id,
        start,
        end,
        label,
        direction,
        lineId,
        wordId,
      }),
    ),
  };
}
