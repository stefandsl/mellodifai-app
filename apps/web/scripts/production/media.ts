import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  realpath,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { MediaIndex } from "../../lib/production/media";
import type { Metrics } from "../../lib/production/model";

const execute = promisify(execFile);
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, 32);

export async function saveJson(path: string, data: unknown) {
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
  await rename(temp, path);
}

export async function readJson(path: string) {
  return JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/u, ""));
}

export async function localFile(path: string) {
  if (/^[/\\]{2}/u.test(path)) throw new Error("A local file is required");
  const actual = await realpath(resolve(path));
  const info = await stat(actual);
  if (!info.isFile() || !info.size || /^[/\\]{2}/u.test(actual))
    throw new Error("Invalid file");
  return { path: actual, size: info.size, modified: info.mtimeMs };
}

const command = (tool: string, args: string[]) =>
  execute(tool, args, {
    encoding: "buffer",
    maxBuffer: 24 * 1024 * 1024,
    timeout: 30 * 60_000,
    windowsHide: true,
  });

export function peaks(data: Buffer, count = 240) {
  const samples = Math.floor(data.length / 2);
  if (!samples) return [];
  const bins = Array.from({ length: count }, (_, i) => {
    let sum = 0;
    const start = Math.floor((i * samples) / count);
    const end = Math.floor(((i + 1) * samples) / count);
    for (let j = start; j < end; j++) sum += data.readInt16LE(2 * j) ** 2;
    return Math.sqrt(sum / Math.max(1, end - start));
  });
  const max = Math.max(1, ...bins);
  return bins.map((n) => Math.round(100 * Math.sqrt(n / max)));
}
export function audioSummary(text: string) {
  const level = text.match(/Integrated loudness:\s*I:\s*(-?[\d.]+)\s*LUFS/iu);
  const peak = text.match(/True peak:\s*Peak:\s*(-?[\d.]+)\s*dBFS/iu);
  return {
    lufs: level && Number.isFinite(Number(level[1])) ? Number(level[1]) : null,
    peak: peak && Number.isFinite(Number(peak[1])) ? Number(peak[1]) : null,
  };
}

export type Analysis = {
  metrics: Metrics;
  waveform: number[];
  stills: { time: number; path: string }[];
};

export class Media {
  readonly recipes: Record<
    string,
    import("@mellodifai/shared/studio-motion").MotionRecipe
  > = {};
  readonly index: MediaIndex = {};
  private readonly ffmpeg = process.env.MDF_FFMPEG || "ffmpeg";
  private readonly ffprobe = process.env.MDF_FFPROBE || "ffprobe";
  constructor(readonly root: string) {}
  async url(input?: string) {
    if (!input) return undefined;
    const file = await localFile(input);
    if (
      ![
        ".wav",
        ".mp3",
        ".flac",
        ".mp4",
        ".webm",
        ".jpg",
        ".jpeg",
        ".png",
        ".webp",
      ].includes(extname(file.path).toLowerCase())
    )
      throw new Error("Unsupported media");
    const id = hash(JSON.stringify(file));
    this.index[id] = file;
    return `/api/studio/media/${id}`;
  }
  async shot(input: string, time: number) {
    const original = await localFile(input);
    const dir = join(this.root, "stills");
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${hash(JSON.stringify([original, time]))}.jpg`);
    if (!(await stat(path).catch(() => null))?.size) {
      const temp = join(dir, `${randomUUID()}.jpg`);
      await command(this.ffmpeg, [
        "-v",
        "error",
        "-nostdin",
        "-n",
        "-threads",
        "2",
        "-filter_threads",
        "1",
        "-ss",
        String(time),
        "-i",
        original.path,
        "-an",
        "-frames:v",
        "1",
        "-vf",
        "scale=400:-2",
        "-q:v",
        "3",
        "-threads",
        "1",
        temp,
      ]);
      await rename(temp, path);
    }
    return this.url(path);
  }
  async analyze(path: string): Promise<Analysis> {
    const file = await localFile(path);
    const folder = join(
      this.root,
      "analysis",
      hash(`v1-${JSON.stringify(file)}`),
    );
    await mkdir(folder, { recursive: true });
    const resultPath = join(folder, "analysis.json");
    try {
      const cached = (await readJson(resultPath)) as Analysis;
      await Promise.all(cached.stills.map((s) => stat(s.path)));
      return cached;
    } catch {
      /* A cancelled analysis can be resumed on the next import. */
    }
    const result = await command(this.ffprobe, [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,width,height,duration",
      "-of",
      "json",
      file.path,
    ]);
    const probe = JSON.parse(result.stdout.toString()) as {
      streams: {
        codec_type: string;
        width?: number;
        height?: number;
        duration?: string;
      }[];
      format: { duration: string };
    };
    const video = probe.streams.find(
      (s) => s.codec_type === "video" && s.duration,
    );
    const audio = probe.streams.find((s) => s.codec_type === "audio");
    const duration = Number(probe.format.duration);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 3600)
      throw new Error("Unsupported duration");
    const input = [
      "-nostdin",
      "-hide_banner",
      "-nostats",
      "-xerror",
      "-threads",
      "3",
      "-filter_threads",
      "1",
      "-i",
      file.path,
    ];
    const pcm = audio
      ? await command(this.ffmpeg, [
          ...input,
          "-vn",
          "-af",
          "ebur128=peak=true:framelog=verbose",
          "-ac",
          "1",
          "-ar",
          "1200",
          "-f",
          "s16le",
          "pipe:1",
        ])
      : null;
    const stills: Analysis["stills"] = [];
    if (video) {
      const count = Math.max(1, Math.min(12, Math.floor(duration / 3)));
      // Decode the entire video once, including the tail. No 4K copy or frame dump.
      const prefix = randomUUID();
      await command(this.ffmpeg, [
        ...input,
        "-an",
        "-vf",
        `fps=${count}/${duration},scale=400:-2`,
        "-q:v",
        "3",
        "-threads",
        "1",
        join(folder, `${prefix}-%02d.jpg`),
      ]);
      for (let i = 0; i < count; i++) {
        const frame = join(
          folder,
          `${prefix}-${String(i + 1).padStart(2, "0")}.jpg`,
        );
        await stat(frame);
        stills.push({
          time: Number((((i + 0.5) * duration) / count).toFixed(3)),
          path: frame,
        });
      }
    }
    const after = await localFile(file.path);
    if (file.modified !== after.modified || file.size !== after.size)
      throw new Error("Media changed during analysis");
    const data: Analysis = {
      metrics: {
        duration,
        width: video?.width ?? 0,
        height: video?.height ?? 0,
        audio: !!audio,
        decoded: !!video && Boolean(pcm?.stdout.length),
        ...audioSummary(pcm?.stderr.toString() ?? ""),
      },
      waveform: pcm ? peaks(pcm.stdout) : [],
      stills,
    };
    await saveJson(resultPath, data);
    return data;
  }
}
