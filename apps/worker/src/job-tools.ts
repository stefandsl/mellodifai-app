import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import {
  normalizeVisualizerParams,
  resolveSongVideo,
  stockBackground,
} from "@mellodifai/shared";
import {
  desktopMediaPreflight,
  mediaTool,
} from "@mellodifai/shared/media-tools";
import { VISUALIZER_PACKAGE, workerPaths } from "./paths.js";

type MediaJob = {
  stage: string;
  video?: string;
  engine?: string;
  visualizer?: unknown;
};
const jobs = new AsyncLocalStorage<MediaJob>();

export function withJobTools<T>(
  stage: string,
  settings: unknown,
  run: () => T,
): T {
  const song = settings as Omit<MediaJob, "stage"> | null;
  return jobs.run({ ...song, stage }, run);
}

const exec = promisify(execFile);
const probes = new Map<string, { until: number; result: Promise<void> }>();
export async function probePython(command: string, modules: string[]) {
  const interpreter = mediaTool(command);
  const key = JSON.stringify([interpreter, modules]);
  const now = Date.now();
  for (const [id, probe] of probes) if (probe.until <= now) probes.delete(id);
  const existing = probes.get(key);
  if (existing) return existing.result;
  const result = exec(
    interpreter,
    [
      "-I",
      "-B",
      "-c",
      "import importlib.util,sys; print(', '.join(m for m in sys.argv[1:] if importlib.util.find_spec(m) is None))",
      ...modules,
    ],
    { timeout: 5000, windowsHide: true, maxBuffer: 8192 },
  ).then(
    ({ stdout }) => {
      if (stdout.trim())
        throw new Error(
          "Missing required Python environment: " + stdout.trim(),
        );
    },
    () => {
      throw new Error(
        "Missing required Python environment: " + modules.join(", "),
      );
    },
  );
  probes.set(key, { until: now + 60_000, result });
  try {
    await result;
  } catch (error) {
    probes.delete(key);
    throw error;
  }
}

// Re-evaluate the current job at every charge boundary. Concurrent jobs may have different engines.
export async function preflightPaidJob(): Promise<void> {
  const job = jobs.getStore();
  if (!job) {
    const missing = desktopMediaPreflight();
    if (missing.length)
      throw new Error("missing_media_tool:" + missing.join(", "));
    return;
  }
  if (job.stage === "lyrics_assist") return;
  for (const tool of ["ffmpeg", "ffprobe"]) mediaTool(tool);
  const desktop = process.env.MDF_DESKTOP === "1";
  const { engineRoot, stemsPython, root } = workerPaths();
  const file = (path: string, label: string) => {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile())
      throw new Error("Missing required component: " + label);
  };
  const song = ["draft_lyrics", "generate_song"].includes(job.stage);
  if (song && (!job.engine || job.engine === "kie"))
    file(join(engineRoot, "tools/kie.mjs"), "kie.mjs");
  const lyric =
    job.stage === "timing" || (song && resolveSongVideo(job.video) === "lyric");
  if (song && resolveSongVideo(job.video) === "visualizer") {
    if (desktop || process.env.REMOTION_BROWSER)
      mediaTool("chrome-headless-shell");
    for (const script of [
      "scripts/render.mjs",
      "node_modules/@remotion/cli/remotion-cli.js",
    ])
      file(join(VISUALIZER_PACKAGE, script), script);
    const { background } = normalizeVisualizerParams(job.visualizer);
    if (desktop && background.mode === "random") {
      const image = basename(stockBackground(background.seed));
      file(join(VISUALIZER_PACKAGE, "stock", image), image);
    }
  }
  if (process.env.REMOTION_BROWSER && lyric) mediaTool("chrome-headless-shell");
  if (desktop && song && !existsSync(process.env.MELLODIFAI_FONTS ?? ""))
    throw new Error("Missing required component: fonts");
  if (lyric) {
    mediaTool("bash");
    for (const script of [
      "tools/workspace_pipeline.sh",
      "tools/produce_song.py",
      "tools/whisper_words.py",
      "tools/align_words.py",
      "tools/make_ass.py",
      "tools/beat_grid.py",
      "tools/beat_this_grid.py",
      "tools/clean_timing.py",
      "tools/retime_echoes.py",
      "tools/anchor_hooks.py",
      "tools/beat_gate.py",
      "motion/scripts/r.mjs",
      "tools/make_srt.py",
    ])
      file(join(engineRoot, script), script);
    await probePython("python", [
      "PIL",
      "librosa",
      "numpy",
      "scipy",
      "soundfile",
    ]);
    await probePython(stemsPython, ["demucs", "torch", "beat_this"]);
  }
  if (job.stage.startsWith("remake_")) {
    if (job.stage === "remake_ingest") mediaTool("yt-dlp");
    if (job.stage !== "remake_rewrite") {
      file(
        join(
          process.env.REMAKE_ENGINE_ROOT ?? engineRoot,
          "tools/analyze_audio.py",
        ),
        "analyze_audio.py",
      );
      await probePython(process.env.REMAKE_PYTHON ?? "python", [
        "librosa",
        "numpy",
      ]);
      // The remake analyser uses its stems/beat branch only when the optional venv exists.
      const stems = process.env.REMAKE_STEMS_PYTHON ?? stemsPython;
      if (existsSync(stems) || existsSync(stems + ".exe"))
        await probePython(stems, ["demucs", "beat_this"]);
    }
    await probePython(
      process.env.REMAKE_LABSE_PYTHON ??
        join(root, "venvs/labse/Scripts/python.exe"),
      ["sentence_transformers"],
    );
  }
}
