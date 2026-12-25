import { spawn } from "node:child_process";
import {
  access,
  copyFile,
  link,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseLyricTiming, type VideoEdit } from "@mellodifai/shared";
import { mediaTool } from "@mellodifai/shared/media-tools";
import { LOCAL_LIMITS } from "../comfy/runtime.js";
import { killTree } from "../engine.js";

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

export function editorEnvironment(workspace: string, env = process.env) {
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

const publicEditorMessages = new Set([
  "An end-card needs a name to show.",
  "A name-tag needs a name to show.",
  "A hook-card needs the text to show, in the user's words.",
  "A hook-title needs the text to show, in the user's words.",
  "The timeline has no picture track to apply a preset to.",
  "No clip under the range.",
]);

export async function editVideo(
  root: string,
  source: string,
  edit: VideoEdit,
  rawTiming: unknown,
  signal: AbortSignal,
) {
  const base = await realpath(root);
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
  let validation: string | undefined;
  try {
    const env = editorEnvironment(workspace);
    await writeFile(
      join(workspace, "edit.json"),
      JSON.stringify({ input, edit, lines }),
    );
    const bounded = AbortSignal.any([
      signal,
      AbortSignal.timeout(LOCAL_LIMITS.takeMs),
    ]);
    bounded.throwIfAborted();
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("./child.ts", import.meta.url))],
      {
        cwd: workspace,
        env,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    );
    child.on("message", (message) => {
      // Only fixed editor diagnostics may reach the job error. Other errors can contain paths.
      if (typeof message === "string" && publicEditorMessages.has(message))
        validation = message;
    });
    let termination: Promise<void> | undefined;
    const abort = () => {
      termination = killTree(child, undefined, true);
      // Observe rejection even if termination fails before the child closes.
      void termination.catch(() => {});
    };
    bounded.addEventListener("abort", abort, { once: true });
    try {
      const code = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      bounded.throwIfAborted();
      if (code !== 0) throw new Error("Editor failed");
    } finally {
      bounded.removeEventListener("abort", abort);
      await termination;
    }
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
    if (subtitles) {
      await access(subtitles);
      const companion = join(workspace, "source.mp4");
      await link(input, companion).catch(() => copyFile(input, companion));
    }
    const outputs = new Set([basename(path)]);
    if (subtitles) {
      outputs.add(basename(subtitles));
      outputs.add("source.mp4");
    }
    for (const entry of await readdir(workspace)) {
      if (!outputs.has(entry))
        await rm(join(workspace, entry), { recursive: true, force: true });
    }
    signal.throwIfAborted();
    return { path, subtitles, workspace };
  } catch {
    await rm(workspace, { recursive: true, force: true });
    throw new Error(
      signal.aborted
        ? "Video editing was cancelled."
        : (validation ??
            "The edit could not be completed. Check the source video, lyric timings and edit settings."),
    );
  }
}
