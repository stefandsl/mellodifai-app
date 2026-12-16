import { execFile } from "node:child_process";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { mediaTool } from "@mellodifai/shared/media-tools";
import type { MotionRecipe } from "@mellodifai/shared/studio-motion";
import {
  frameAt,
  scanMotion,
  verifyMotion,
  withCanvas,
} from "../../../worker/src/studio/canvas";
import type { Recording } from "../../lib/production/model";
import { checkTimes, compareFrame } from "./compare";
import type { InputRecording } from "./manifest";
import { audioSummary, hash, type Media, readJson, saveJson } from "./media";
import { resolveStory } from "./story";

const execute = promisify(execFile);
async function gainToMatch(path: string, target: number | null) {
  const result = await execute(
    mediaTool("ffmpeg"),
    [
      "-v",
      "info",
      "-nostdin",
      "-nostats",
      "-hide_banner",
      "-i",
      path,
      "-vn",
      "-af",
      "ebur128=peak=true:framelog=verbose",
      "-f",
      "null",
      "-",
    ],
    { timeout: 120_000, windowsHide: true },
  );
  const source = audioSummary(result.stderr);
  if (source.lufs == null || target == null)
    throw new Error("Cannot determine gain");
  return Number((target - source.lufs).toFixed(1));
}

async function drawBoard(
  recipe: MotionRecipe,
  folder: string,
  reference: string,
  times: number[],
) {
  const files = await verifyMotion(recipe);
  const access = {
    language: recipe.language,
    load: async (path: string) => {
      const data = files.get(path);
      if (!data) throw new Error("Unregistered asset");
      return data;
    },
  };
  const checks = await withCanvas(
    { ...access, width: 3840, height: 2160 },
    async (page, duration) => {
      const values = [];
      for (const time of checkTimes(duration)) {
        const path = join(folder, `check-${values.length + 1}.jpg`);
        await writeFile(path, await frameAt(page, time));
        values.push(await compareFrame(reference, path, time, true));
      }
      return values;
    },
  );
  await withCanvas({ ...access, width: 640, height: 360 }, async (page) => {
    for (const [index, time] of times.entries()) {
      await writeFile(
        join(folder, `card-${index + 1}.jpg`),
        await frameAt(page, time, 0.82),
      );
    }
  });
  await saveJson(join(folder, "checks.json"), checks);
  return checks;
}

export async function inspectMotion(
  media: Media,
  input: InputRecording,
  result: Recording,
) {
  const cfg = input.motion;
  if (!cfg || !input.video || !input.timing || !input.audio || !result.metrics)
    throw new Error("Motion source incomplete");
  const gain = await gainToMatch(input.audio, result.metrics.lufs);
  const { recipe, cards } = await scanMotion(cfg.root, cfg.language, gain);
  if (
    recipe.audio.path !== (await realpath(input.audio)) ||
    recipe.assets[`${cfg.language}/lines.json`]?.path !==
      (await realpath(input.timing)) ||
    Math.abs(result.metrics.duration - recipe.duration) > 0.5
  )
    throw new Error("Motion sources do not match the master");
  const scenes = resolveStory(
    cards,
    await readJson(input.timing),
    result.lines,
    recipe.duration,
  );
  const folder = join(
    media.root,
    "motion",
    hash(`cards-v1:${recipe.id}:${result.video}`),
  );
  await mkdir(folder, { recursive: true });
  let checks: NonNullable<Recording["motion"]>["checks"];
  try {
    checks = JSON.parse(await readFile(join(folder, "checks.json"), "utf8"));
    if (checks.length !== 10) throw Error();
    await Promise.all(
      scenes.map((_, i) => stat(join(folder, `card-${i + 1}.jpg`))),
    );
  } catch {
    checks = await drawBoard(
      recipe,
      folder,
      input.video,
      scenes.map((s) => s.time),
    );
  }
  for (const [index, scene] of scenes.entries())
    scene.image = await media.url(join(folder, `card-${index + 1}.jpg`));
  result.motion = { id: recipe.id, frames: result.scenes, checks };
  result.scenes = scenes;
  return recipe;
}
