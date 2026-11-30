import { dirname } from "node:path";
import type { StageContext } from "../loop.js";

const QUIET = ["-hide_banner", "-loglevel", "error", "-y"];

// Collects what a child prints (ffprobe on stdout, ffmpeg's filters on stderr) without logging it.
type MeasureContext = Pick<StageContext, "ws" | "engine" | "signal">;
function quiet(context: MeasureContext, sink: (line: string) => void) {
  return context.engine.withWorkspace(
    context.ws.root,
    async (line) => sink(line),
    context.signal,
  );
}

// Count decoded PCM after resampling. MP3 container duration includes encoder padding.
export async function decodedFrames(context: MeasureContext, file: string) {
  let frames = 0;
  await quiet(context, (line) => {
    const match = /Number of samples: (\d+)/u.exec(line);
    if (match) frames = Number(match[1]);
  }).run(
    "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-nostats",
      "-i",
      file,
      "-vn",
      "-af",
      "aresample=48000,astats=measure_perchannel=none:measure_overall=Number_of_samples",
      "-f",
      "null",
      "-",
    ],
    { cwd: dirname(file) },
  );
  return frames > 0 ? frames : null;
}

export async function probeSeconds(
  context: StageContext,
  file: string,
): Promise<number> {
  let out = "";
  await quiet(context, (line) => {
    out += line;
  }).run(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      file,
    ],
    { cwd: dirname(file) },
  );
  const seconds = Number(out.trim());
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

// The mean level of a stretch of a file in dB (ffmpeg volumedetect), or null when unreadable.
export async function meanVolume(
  context: StageContext,
  file: string,
  from: number,
  to: number,
): Promise<number | null> {
  let found: number | null = null;
  const read = (line: string) => {
    const match = /mean_volume:\s*(-?[\d.]+) dB/u.exec(line);
    if (match?.[1]) found = Number(match[1]);
  };
  await context.engine
    .withWorkspace(context.ws.root, async (line) => read(line), context.signal)
    .run(
      "ffmpeg",
      [
        "-hide_banner",
        "-nostats",
        "-ss",
        from.toFixed(2),
        "-t",
        Math.max(0.1, to - from).toFixed(2),
        "-i",
        file,
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
      ],
      { cwd: context.ws.root, onStderr: read },
    );
  return found;
}

export async function encode(
  context: StageContext,
  source: string,
  target: string,
  format: "flac" | { mp3: number },
  cut?: { from: number; to: number },
): Promise<void> {
  await context.engine.run(
    "ffmpeg",
    [
      ...QUIET,
      ...(cut
        ? ["-ss", cut.from.toFixed(2), "-t", (cut.to - cut.from).toFixed(2)]
        : []),
      "-i",
      source,
      "-map_metadata",
      "-1",
      "-vn",
      ...(format === "flac"
        ? ["-c:a", "flac"]
        : ["-c:a", "libmp3lame", "-b:a", `${format.mp3}k`]),
      target,
    ],
    { cwd: context.ws.root, outputs: [target] },
  );
}

export type SpliceOptions = {
  // The part to replace, in seconds of the original.
  start: number;
  end: number;
  duration: number;
  // Where the new audio file starts on the original's clock (the window's start).
  offset: number;
  crossfade: number;
  // When present, place the inner ends of the fades on quarter-beat subdivisions.
  bpm?: number;
  // Applied to the new audio so it sits at the original's level.
  gainDb: number;
};

// ffmpeg arguments that put [start, end] of `part` (a file whose time 0 is `offset` in the
// original) into `original`, crossfading both seams, the song's length unchanged.
export function spliceArgs(
  original: string,
  part: string,
  target: string,
  options: SpliceOptions,
): string[] {
  const { start, end, duration, offset } = options;
  const frame = (seconds: number) => Math.round(seconds * 48000);
  const left = frame(start);
  const right = frame(end);
  const fade = Math.min(
    frame(options.crossfade),
    Math.floor((right - left) / 2),
  );
  const grid =
    options.bpm && options.bpm > 0 ? (48000 * 60) / options.bpm / 4 : 0;
  const maxFade = Math.floor((right - left) / 2);
  const headFade = grid
    ? Math.min(
        maxFade,
        Math.max(1, Math.round((Math.floor(left / grid) + 1) * grid) - left),
      )
    : fade;
  const tailFade = grid
    ? Math.min(
        maxFade,
        Math.max(1, right - Math.round((Math.ceil(right / grid) - 1) * grid)),
      )
    : fade;
  const from = left - frame(offset);
  const fmt = "aresample=48000,aformat=sample_fmts=s32:channel_layouts=stereo";
  const filters = [
    `[1:a]${fmt},atrim=start_sample=${from}:end_sample=${from + right - left},asetpts=PTS-STARTPTS,volume=${options.gainDb.toFixed(2)}dB:precision=double[mid]`,
  ];
  let current = "mid";
  if (left > 0) {
    filters.push(
      `[0:a]${fmt},atrim=end_sample=${left + headFade},asetpts=PTS-STARTPTS[head]`,
      headFade
        ? `[head][mid]acrossfade=ns=${headFade}:c1=tri:c2=tri[hm]`
        : "[head][mid]concat=n=2:v=0:a=1[hm]",
    );
    current = "hm";
  }
  if (right < frame(duration)) {
    filters.push(
      `[0:a]${fmt},atrim=start_sample=${right - tailFade},asetpts=PTS-STARTPTS[tail]`,
      tailFade
        ? `[${current}][tail]acrossfade=ns=${tailFade}:c1=tri:c2=tri[out]`
        : `[${current}][tail]concat=n=2:v=0:a=1[out]`,
    );
    current = "out";
  }
  return [
    ...QUIET,
    "-i",
    original,
    "-i",
    part,
    "-filter_complex",
    filters.join(";"),
    "-map",
    `[${current}]`,
    "-c:a",
    "flac",
    target,
  ];
}

export async function splice(
  context: StageContext,
  original: string,
  part: string,
  target: string,
  options: SpliceOptions,
): Promise<void> {
  await context.engine.run(
    "ffmpeg",
    spliceArgs(original, part, target, options),
    {
      cwd: context.ws.root,
      outputs: [target],
    },
  );
}

// The level difference that brings `part` (over [start, end] of the original's clock) to the
// original's level, within 6 dB; 0 when either cannot be measured.
export async function matchGain(
  context: StageContext,
  original: string,
  part: string,
  start: number,
  end: number,
  offset: number,
): Promise<number> {
  const [a, b] = await Promise.all([
    meanVolume(context, original, start, end),
    meanVolume(context, part, start - offset, end - offset),
  ]);
  if (a === null || b === null) return 0;
  return Math.max(-6, Math.min(6, Math.round((a - b) * 100) / 100));
}
