import { AsyncLocalStorage } from "node:async_hooks";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  desktopMediaPreflight,
  mediaTool,
} from "@mellodifai/shared/media-tools";
import { workerPaths } from "./paths.js";

type MediaJob = { stage: string; video?: string; engine?: string };
const jobs = new AsyncLocalStorage<MediaJob>();

export function withJobTools<T>(
  stage: string,
  settings: unknown,
  run: () => T,
): T {
  const song = settings as { video?: string; engine?: string } | null;
  return jobs.run({ ...song, stage }, run);
}

// Re-evaluate the current job at every charge boundary. Concurrent jobs may have different engines.
export function preflightPaidJob(): void {
  const job = jobs.getStore();
  if (!job) {
    desktopMediaPreflight();
    return;
  }
  if (job.stage === "lyrics_assist") return;
  for (const tool of ["ffmpeg", "ffprobe"]) mediaTool(tool);
  const desktop = process.env.MDF_DESKTOP === "1";
  const { engineRoot, stemsPython } = workerPaths();
  const file = (path: string, label: string) => {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile())
      throw new Error("Missing required component: " + label);
  };
  const song = ["draft_lyrics", "generate_song"].includes(job.stage);
  if (song && (!job.engine || job.engine === "kie"))
    file(join(engineRoot, "tools/kie.mjs"), "kie.mjs");
  const lyric = job.stage === "timing" || (song && job.video === "lyric");
  if (
    (song && job.video === "visualizer" && desktop) ||
    (process.env.REMOTION_BROWSER && lyric)
  )
    mediaTool("chrome-headless-shell");
  if (!desktop) return;
  if (song && !existsSync(process.env.MELLODIFAI_FONTS ?? ""))
    throw new Error("Missing required component: fonts");
  const python = (command: string, modules: string[]) => {
    const interpreter = mediaTool(command);
    const probe = spawnSync(
      interpreter,
      ["-I", "-B", "-c", "import " + modules.join(",")],
      { windowsHide: true, stdio: "ignore" },
    );
    if (probe.status !== 0)
      throw new Error(
        "Missing required Python environment: " + modules.join(", "),
      );
  };
  if (lyric) {
    mediaTool("bash");
    for (const script of [
      "tools/workspace_pipeline.sh",
      "motion/scripts/r.mjs",
      "tools/make_srt.py",
    ])
      file(join(engineRoot, script), script);
    python("python", ["PIL", "librosa"]);
    python(stemsPython, ["demucs", "torch"]);
  }
  if (job.stage.startsWith("remake_")) {
    mediaTool("yt-dlp");
    file(join(engineRoot, "tools/analyze_audio.py"), "analyze_audio.py");
    python(process.env.REMAKE_PYTHON ?? "python", ["librosa", "numpy"]);
    python(process.env.REMAKE_STEMS_PYTHON ?? stemsPython, [
      "demucs",
      "beat_this",
    ]);
    python(process.env.REMAKE_LABSE_PYTHON ?? "", ["sentence_transformers"]);
  }
}
