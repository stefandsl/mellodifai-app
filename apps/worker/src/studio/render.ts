import { execFile, spawn } from "node:child_process";
import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

import { mediaTool } from "@mellodifai/shared/media-tools";
import {
  type MotionRecipe,
  type MotionRequest,
  motionRange,
} from "@mellodifai/shared/studio-motion";
import { frameAt, verifyMotion, withCanvas } from "./canvas.js";

export class StorageLow extends Error {}

// Match the desktop stack's default data reserve in ops/lib/native/logs.ts.
// Leave an additional buffer between periodic checks, including faststart.
export const DESKTOP_RESERVE = 5 * 1024 ** 3;
export function requiredSpace(mode: MotionRequest["mode"], seconds: number) {
  const bytesPerSecond = mode === "master" ? 8_000_000 : 1_000_000;
  return DESKTOP_RESERVE + 64 * 1024 ** 2 + Math.ceil(seconds * bytesPerSecond);
}

async function checkSpace(folder: string, needed: number) {
  const info = await statfs(folder);
  if (info.bavail * info.bsize < needed)
    throw new StorageLow("Not enough working space");
}

export async function inspectOutput(
  path: string,
  width: number,
  height: number,
  seconds: number,
) {
  const result = await promisify(execFile)(
    mediaTool("ffprobe"),
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,width,height",
      "-of",
      "json",
      path,
    ],
    { windowsHide: true, timeout: 30_000 },
  );
  const data = JSON.parse(result.stdout) as {
    format: { duration: string };
    streams: { codec_type: string; width?: number; height?: number }[];
  };
  const duration = Number(data.format.duration);
  if (
    !data.streams.some(
      (s) =>
        s.codec_type === "video" && s.width === width && s.height === height,
    ) ||
    !data.streams.some((s) => s.codec_type === "audio") ||
    !Number.isFinite(duration) ||
    Math.abs(duration - seconds) > 0.1
  )
    throw new Error("Incomplete local render");
}

// Stream frames directly into one encoder. No intermediate 4K sequence, temporary
// HTTP listener, user profile, shell commands, or credentials in the renderer.
export async function renderMotion(
  recipe: MotionRecipe,
  request: MotionRequest,
  path: string,
  signal: AbortSignal,
  progress: (value: number) => Promise<void>,
) {
  if (request.recipe !== recipe.id) throw new Error("Mismatched recipe");
  const { first, frames, width, height } = motionRange(
    request,
    recipe.duration,
  );
  const seconds = frames / 30;
  const folder = dirname(path);
  await checkSpace(folder, requiredSpace(request.mode, seconds));
  signal.throwIfAborted();
  const files = await verifyMotion(recipe);
  await withCanvas(
    {
      language: recipe.language,
      width,
      height,
      signal,
      load: async (path) => {
        const file = files.get(path);
        if (!file) throw new Error("Missing file");
        return file;
      },
    },
    async (page, duration) => {
      if (Math.abs(duration - recipe.duration) > 0.01)
        throw new Error("Changed duration");
      const ffmpeg = spawn(
        mediaTool("ffmpeg"),
        [
          "-nostdin",
          "-n",
          "-hide_banner",
          "-v",
          "error",
          "-filter_threads",
          "1",
          "-f",
          "image2pipe",
          "-vcodec",
          "mjpeg",
          "-framerate",
          "30",
          "-i",
          "pipe:0",
          "-ss",
          String(first / 30),
          "-protocol_whitelist",
          "file",
          "-i",
          recipe.audio.path,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-crf",
          "18",
          "-pix_fmt",
          "yuv420p",
          "-profile:v",
          "high",
          "-g",
          "60",
          "-r",
          "30",
          "-threads",
          "4",
          "-af",
          `volume=${recipe.gain}dB`,
          "-c:a",
          "aac",
          "-b:a",
          "256k",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-t",
          String(seconds),
          "-movflags",
          "+faststart",
          "-f",
          "mp4",
          path,
        ],
        { windowsHide: true, stdio: ["pipe", "ignore", "ignore"], signal },
      );
      const result = new Promise<boolean>((resolve) => {
        ffmpeg.once("error", () => resolve(false));
        ffmpeg.once("close", (code) => resolve(code === 0));
      });
      let last = 0;
      async function* render() {
        for (let i = 0; i < frames; i++) {
          signal.throwIfAborted();
          const percent = Math.floor((i * 100) / frames);
          if (i % 150 === 0)
            await checkSpace(folder, requiredSpace(request.mode, 0));
          if (percent > last) {
            await progress(percent);
            last = percent;
          }
          yield await frameAt(page, (first + i) / 30);
        }
      }
      try {
        await pipeline(render(), ffmpeg.stdin, { signal });
        if (!(await result)) throw new Error("Local encoder stopped");
      } finally {
        if (ffmpeg.exitCode === null && !ffmpeg.killed) ffmpeg.kill();
        await result;
      }
    },
  );
  signal.throwIfAborted();
  await inspectOutput(path, width, height, seconds);
}
