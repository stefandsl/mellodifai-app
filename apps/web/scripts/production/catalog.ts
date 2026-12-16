import { readFile } from "node:fs/promises";
import { z } from "zod";
import type {
  Catalog,
  Edition,
  Family,
  Question,
  Recording,
} from "../../lib/production/model";
import { filmBoard } from "./film";
import {
  type InputEdition,
  type InputRecording,
  manifestSchema,
} from "./manifest";
import { hash, localFile, Media, readJson } from "./media";
import {
  parseWeekly,
  readCaptions,
  sceneLabel,
  stillScene,
  timedLines,
} from "./parse";
import { readSceneSheet, writeDraft } from "./story";

async function content(path?: string) {
  if (!path) return "";
  const file = await localFile(path);
  if (file.size > 2_000_000) throw new Error("Text file too large");
  return (await readFile(file.path, "utf8")).replace(/^\uFEFF/u, "").trim();
}
async function recordingOf(
  media: Media,
  input: InputRecording,
  questions: Question[],
) {
  const source = input.video ?? input.audio;
  if (!source) throw new Error("Missing recording");
  const { metrics, stills, waveform } = await media.analyze(source);
  if (input.video && !metrics.width) throw new Error("Expected video");
  const video = await media.url(input.video);
  const audio = await media.url(input.audio);
  const timing = input.timing
    ? await readJson((await localFile(input.timing)).path)
    : undefined;
  const lines = timing
    ? timedLines(timing, metrics.duration)
    : input.captions
      ? readCaptions(await content(input.captions), metrics.duration)
      : [];
  const result: Recording = {
    id: input.id,
    title: input.title,
    video,
    audio,
    cover: await media.url(input.cover),
    short: await media.url(input.short),
    releaseTitle: input.releaseTitle,
    metrics,
    lines,
    waveform,
    scenes: [],
  };
  if (input.beats) {
    const { duration } = z
      .object({ duration: z.number().positive().optional() })
      .parse(await readJson(input.beats));
    if (duration)
      metrics.timingDelta = Number(
        Math.abs(duration - metrics.duration).toFixed(3),
      );
  }
  if (input.uploadLog) {
    const log = z
      .object({
        privacyStatus: z.enum(["private", "unlisted", "public"]),
        uploadedAt: z.string(),
      })
      .parse(await readJson(input.uploadLog));
    result.upload = {
      privacy: log.privacyStatus,
      date: new Date(log.uploadedAt).toISOString(),
    };
  }
  const draft = timing
    ? await writeDraft(media.root, timing, lines, metrics.duration)
    : undefined;
  if (draft && !input.film && !input.motion) {
    result.story = input.story ? "custom" : "draft";
    result.scenes = input.story
      ? readSceneSheet(
          await readJson((await localFile(input.story)).path),
          timing,
          lines,
          metrics.duration,
        )
      : draft.scenes;
    if (input.video) {
      for (const scene of result.scenes)
        scene.image = await media.shot(input.video, scene.time);
    }
  } else if (input.film) {
    const board = await filmBoard(media, input.film, metrics.duration);
    questions.push(...board.questions);
    result.scenes = board.scenes;
  } else {
    for (const [i, s] of stills.entries()) {
      const image = await media.url(s.path);
      if (image)
        result.scenes.push(
          stillScene(i, s.time, image, sceneLabel(lines, s.time)),
        );
    }
  }
  if (input.motion) {
    const { inspectMotion } = await import("./motion");
    const recipe = await inspectMotion(media, input, result);
    media.recipes[recipe.id] = recipe;
  }
  return result;
}

async function editionOf(
  media: Media,
  input: InputEdition,
  results?: Map<string, string>,
): Promise<Edition> {
  const recordings: Recording[] = [];
  const questions: Question[] = [];
  for (const entry of input.recordings)
    recordings.push(await recordingOf(media, entry, questions));
  if (new Set(questions.map((q) => q.id)).size !== questions.length)
    throw new Error("Questions need unique IDs");
  const samples: Edition["samples"] = [];
  for (const sample of input.samples ?? []) {
    const line = recordings[0]?.lines[sample.index];
    if (!line || samples.some((s) => s.line === line.id))
      throw new Error("Invalid sample line");
    const urls: string[] = [];
    for (const file of sample.files) {
      const url = await media.url(file);
      if (url) urls.push(url);
    }
    samples.push({ line: line.id, urls });
  }
  const lyrics = await content(input.lyrics);
  if (lyrics.length > 14000) throw new Error("Lyrics too long");
  const style = await content(input.style);
  const fingerprint = hash(
    JSON.stringify({
      lyrics,
      style,
      questions,
      samples,
      locale: input.locale,
      template: input.template,
      recordings: recordings.map((r) => ({
        id: r.id,
        audio: r.audio,
        video: r.video,
        short: r.short,
        lines: r.lines,
        motion: r.motion?.id,
        // Analysis thumbnails can be regenerated with different filenames.
        scenes: r.scenes.map((s) =>
          s.id.startsWith("frame-") || r.motion
            ? { id: s.id, time: s.time }
            : r.story
              ? { ...s, image: undefined }
              : s,
        ),
      })),
    }),
  );
  return {
    id: input.id,
    title: input.title,
    locale: input.locale,
    template: input.template,
    region: input.region,
    thumbnail:
      input.thumbnailScene === undefined
        ? undefined
        : (recordings[0]?.motion?.frames ?? recordings[0]?.scenes)?.[
            input.thumbnailScene
          ]?.image,
    timeZone: input.timeZone,
    credits: input.credits,
    lyrics,
    style,
    recordings,
    questions,
    samples,
    fingerprint,
    resultId: input.resultId ? results?.get(input.resultId) : undefined,
  };
}

// A single, offline, owner-supplied manifest is the only file discovery surface.
// Never accept paths, commands or provider credentials from a browser.
export async function buildCatalog(input: unknown, root: string) {
  const cfg = manifestSchema.parse(input);
  const media = new Media(root);
  const report = cfg.weekly
    ? parseWeekly(await readJson(cfg.weekly))
    : undefined;
  const catalog: Catalog = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    families: [],
    results: report?.results ?? [],
    measuredAt: report?.measuredAt,
  };
  for (const group of cfg.families) {
    const family: Family = {
      id: group.id,
      title: group.title,
      concept: group.concept,
      editions: [],
    };
    for (const edition of group.editions) {
      try {
        family.editions.push(await editionOf(media, edition, report?.map));
      } catch (error) {
        throw new Error(`Cannot read edition ${edition.id}`, { cause: error });
      }
    }
    catalog.families.push(family);
  }
  return { catalog, index: media.index, recipes: media.recipes };
}
