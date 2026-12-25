import { execFile } from "node:child_process";
import { access, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parseLyricTiming, type VideoEdit } from "@mellodifai/shared";
import { mediaTool } from "@mellodifai/shared/media-tools";

export function timedWords(raw: unknown) {
  return (parseLyricTiming(raw)?.lines ?? []).map((line) => {
    if (line.words?.length)
      return line.words.map((w) => ({
        text: w.word,
        startSec: w.start,
        endSec: w.end,
      }));
    const tokens = line.text.trim().split(/\s+/u).filter(Boolean);
    return tokens.map((text, i) => ({
      text,
      startSec: line.start + ((line.end - line.start) * i) / tokens.length,
      endSec: line.start + ((line.end - line.start) * (i + 1)) / tokens.length,
    }));
  });
}

function requireDataDrive(path: string) {
  if (!isAbsolute(path) || /^(?:\\\\[?.]\\)?c:/iu.test(path))
    throw new Error("Choose an absolute data folder outside the C drive.");
}
export function editorEnvironment(workspace: string, env = process.env) {
  requireDataDrive(workspace);
  let ffmpeg: string;
  try {
    ffmpeg = mediaTool("ffmpeg", env);
  } catch {
    throw new Error("The worker could not find the app's FFmpeg.");
  }
  return {
    PATH: env.PATH ?? env.Path,
    SystemRoot: env.SystemRoot,
    MAKEMYCLIP_FALLBACK_FONT: env.MAKEMYCLIP_FALLBACK_FONT,
    MAKEMYCLIP_WORKSPACE: workspace,
    MAKEMYCLIP_FFMPEG_PATH: ffmpeg,
    TMP: workspace,
    TEMP: workspace,
    TMPDIR: workspace,
  };
}

export async function editVideo(
  root: string,
  source: string,
  edit: VideoEdit,
  rawTiming: unknown,
  signal: AbortSignal,
) {
  requireDataDrive(root);
  const base = await realpath(root);
  requireDataDrive(base);
  const input = await realpath(source).catch(() => {
    throw new Error("The source video is missing on this worker.");
  });
  const rel = relative(base, input);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error("The source video must belong to this song.");
  const lines = timedWords(rawTiming);
  if (
    ["video_captions", "video_export_interchange", "video_short"].includes(
      edit.operation,
    ) &&
    !lines.some((line) => line.length)
  )
    throw new Error("This edit needs timed lyrics on the chosen take.");
  if (
    edit.operation === "video_short" &&
    (!lines[edit.first_line - 1]?.length || !lines[edit.last_line - 1]?.length)
  )
    throw new Error("Choose a range within the song's timed lyric lines.");
  const workspace = await mkdtemp(join(base, "video-edit-"));
  const env = editorEnvironment(workspace);
  await writeFile(
    join(workspace, "edit.json"),
    JSON.stringify({ input, edit, lines }),
  );
  try {
    await promisify(execFile)(
      process.execPath,
      [fileURLToPath(new URL("./child.ts", import.meta.url))],
      { cwd: workspace, env, signal, windowsHide: true },
    );
    const interchange = edit.operation === "video_export_interchange";
    const path = join(
      workspace,
      interchange
        ? edit.format === "fcpxml"
          ? "edit.fcpxml"
          : "edit.xml"
        : edit.operation === "video_short"
          ? "short.mp4"
          : "main.mp4",
    );
    const subtitles = interchange ? join(workspace, "edit.srt") : undefined;
    await access(path);
    if (subtitles) await access(subtitles);
    return { path, subtitles };
  } catch {
    throw new Error(
      signal.aborted
        ? "Video editing was cancelled."
        : "The edit could not be completed. Check the source video, lyric timings and edit settings.",
    );
  }
}
