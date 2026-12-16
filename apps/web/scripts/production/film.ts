import { isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";
import type { Question, Scene } from "../../lib/production/model";
import type { InputRecording } from "./manifest";
import { type Media, readJson } from "./media";

const id = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k));
const question = z.object({
  k: id,
  text: z.string().min(1),
  rec: z.string().optional(),
  options: z
    .array(
      z.object({
        k: id,
        label: z.string(),
        note: z.string().default(""),
        credits: z.number().nonnegative().optional(),
      }),
    )
    .min(2),
});
const boardSchema = z.object({
  dur: z.number().positive(),
  asks: z.array(question).default([]),
  shots: z
    .array(
      z.object({
        id,
        t: z.number().nonnegative(),
        d: z.number().positive(),
        lyric: z.string().nullish(),
        action: z.string().nullish(),
        img: z.string().nullish(),
        ask: question.nullish(),
        versions: z
          .array(
            z.object({
              label: z.string(),
              note: z.string().default(""),
              clip: z.string().nullish(),
            }),
          )
          .nullish(),
      }),
    )
    .min(1),
});
function questionOf(ask: z.infer<typeof question>, scene?: string): Question {
  if (new Set(ask.options.map((o) => o.k)).size !== ask.options.length)
    throw new Error("Duplicate option");
  return {
    id: ask.k,
    prompt: ask.text,
    scene,
    options: ask.options.map((o) => ({
      id: o.k,
      label: o.label,
      note: o.note,
      recommended: ask.rec === o.k,
      credits: o.credits,
    })),
  };
}
export async function filmBoard(
  media: Media,
  film: NonNullable<InputRecording["film"]>,
  duration: number,
) {
  const board = boardSchema.parse(await readJson(film.board));
  if (Math.abs(board.dur - duration) > 0.5)
    throw new Error("Film and shot list have different durations");
  const asset = async (name: string) => {
    const candidate = resolve(film.root, name);
    const rel = relative(film.root, candidate);
    if (isAbsolute(name) || rel.startsWith("..") || isAbsolute(rel))
      throw new Error("Invalid film asset");
    const url = await media.url(candidate);
    if (!url) throw new Error("Missing film asset");
    return url;
  };
  const scenes: Scene[] = [];
  const questions: Question[] = [];
  for (const s of board.shots) {
    if (
      s.t >= duration ||
      s.t + s.d > duration + 0.5 ||
      s.t < (scenes.at(-1)?.time ?? 0) ||
      scenes.some((o) => o.id === s.id)
    )
      throw new Error("Invalid shot list");
    const scene: Scene = {
      id: s.id,
      label: s.lyric || s.action || s.id,
      time: s.t,
      direction: s.action ?? undefined,
      image: s.img ? await asset(s.img) : undefined,
    };
    if (s.versions) {
      scene.versions = [];
      for (const v of s.versions) {
        if (v.clip)
          scene.versions.push({
            label: v.label,
            note: v.note,
            video: await asset(v.clip),
          });
      }
    }
    scenes.push(scene);
    if (s.ask) questions.push(questionOf(s.ask, s.id));
  }
  for (const ask of board.asks) {
    const scene = scenes.find((s) =>
      ask.k.toLowerCase().startsWith(`${s.id.toLowerCase()}-`),
    );
    questions.push(questionOf(ask, scene?.id));
  }
  if (new Set(questions.map((q) => q.id)).size !== questions.length)
    throw new Error("Duplicate question");
  return { scenes, questions };
}
