import { spawn } from "node:child_process";
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type EditWarning,
  editWarning,
  isHistoryOperation,
  lyricWordRange,
  timedWords,
  timelineState,
  type VideoEdit,
} from "@mellodifai/shared";
import {
  measureDuration,
  sourceFingerprint,
} from "@mellodifai/shared/edit-download";
import { mediaTool } from "@mellodifai/shared/media-tools";
import { LOCAL_LIMITS } from "../comfy/runtime.js";
import { killTree } from "../engine.js";

export { timedWords } from "@mellodifai/shared";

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
  "Invalid source range",
  "edit_no_undo",
  "edit_no_redo",
]);

export async function editVideo(
  root: string,
  source: string,
  edit: VideoEdit,
  rawTiming: unknown,
  signal: AbortSignal,
  progress?: (percent: number) => Promise<void>,
  attempt?: string | null,
) {
  const base = await realpath(root);
  const input = await realpath(source).catch(() => {
    throw new Error("The source video is missing on this worker.");
  });
  const rel = relative(base, input);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error("The source video must belong to this song.");
  if (
    edit.operation === "video_timeline" &&
    edit.history.fingerprint !== (await sourceFingerprint(input))
  )
    throw Error("Source render changed. Reload the timeline.");
  const lines = timedWords(rawTiming);
  if (
    ["video_captions", "video_export_interchange", "video_short"].includes(
      edit.operation,
    ) &&
    !lines.some((line) => line.length)
  )
    throw new Error("This edit needs timed lyrics on the chosen take.");
  const range =
    edit.operation === "video_short"
      ? lyricWordRange(lines, edit.first_line, edit.last_line)
      : null;
  if (edit.operation === "video_short" && !range)
    throw new Error("Choose a range within the song's timed lyric lines.");
  if (
    attempt &&
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(attempt)
  )
    throw Error("Invalid edit attempt");
  const workspace = attempt
    ? join(base, "video-edit-" + attempt.replaceAll("-", ""))
    : await mkdtemp(join(base, "video-edit-"));
  if (attempt) await mkdir(workspace);
  let validation: string | undefined;
  try {
    const editorInput = join(workspace, "source.mp4");
    if (isHistoryOperation(edit.operation)) {
      const dir = dirname(input);
      if (
        source.split(/[\\/]/u).includes("..") ||
        dirname(dir) !== base ||
        !/^video-edit-[a-zA-Z0-9]+$/u.test(basename(dir)) ||
        !(await lstat(dirname(source))).isDirectory() ||
        relative(base, source) !== relative(base, input)
      )
        throw Error("Invalid edit folder");
      for (const name of [
        "composition.json",
        "composition-ops.json",
        "source.mp4",
        "media-id.json",
      ]) {
        const file = join(dir, name);
        const entry = await lstat(file).catch((err: NodeJS.ErrnoException) => {
          if (err.code === "ENOENT") validation = "edit_no_history";
          throw err;
        });
        if (!entry.isFile()) throw Error("Invalid edit history");
        await copyFile(file, join(workspace, name));
      }
    } else await copyFile(input, editorInput);
    const env = editorEnvironment(workspace);
    await writeFile(
      join(workspace, "edit.json"),
      JSON.stringify({
        input: editorInput,
        edit,
        lines,
        range,
        timelineCuts:
          edit.operation === "video_timeline"
            ? {
                ...timelineState(edit.history),
                sourceDurationMs: await measureDuration(input),
              }
            : undefined,
      }),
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
    const warnings = new Set<EditWarning>();
    let pending = Promise.resolve();
    child.on("message", (message) => {
      if (message && typeof message === "object") {
        if ("warning" in message) {
          const key = editWarning.safeParse(message.warning);
          if (key.success) warnings.add(key.data);
        }
        if (
          "progress" in message &&
          typeof message.progress === "number" &&
          message.progress > 10 &&
          message.progress < 85
        ) {
          const value = message.progress;
          pending = pending.then(() => progress?.(value));
          void pending.catch(() => {});
        }
      }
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
      await pending;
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
    }
    const outputs = new Set([
      basename(path),
      "source.mp4",
      "composition.json",
      "composition-ops.json",
      "media-id.json",
    ]);
    if (subtitles) outputs.add(basename(subtitles));
    for (const entry of await readdir(workspace)) {
      if (!outputs.has(entry))
        await rm(join(workspace, entry), { recursive: true, force: true });
    }
    signal.throwIfAborted();
    return { path, subtitles, workspace, warnings: [...warnings] };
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
