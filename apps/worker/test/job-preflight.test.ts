import { basename } from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import { withJobTools } from "../src/job-tools.js";
import { paidCall } from "../src/providers/paid.js";
import { recordingLedger } from "./support/ledger.js";

const fixture = vi.hoisted(() => ({ missing: "" }));
vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  statSync: (path: string) => ({
    isFile: () => basename(path) !== fixture.missing,
  }),
  existsSync: (path: string) => basename(path) !== fixture.missing,
}));
vi.mock("@mellodifai/shared/media-tools", async (original) => ({
  ...(await original<typeof import("@mellodifai/shared/media-tools")>()),
  mediaTool: (tool: string) => {
    if (tool === fixture.missing) throw new Error("Missing " + tool);
    return tool + "/" + fixture.missing;
  },
}));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  execFile: Object.assign(vi.fn(), {
    [promisify.custom]: async (_cmd: string, args: string[]) => ({
      stdout: args.includes(fixture.missing) ? fixture.missing : "",
    }),
  }),
}));
afterEach(() => vi.unstubAllEnvs());

const stages = {
  generate_song: [
    "ffmpeg",
    "ffprobe",
    "kie.mjs",
    "chrome-headless-shell",
    "render.mjs",
    "remotion-cli.js",
    "bg-01.jpg",
    "fonts",
  ],
  timing: [
    "bash",
    "workspace_pipeline.sh",
    "produce_song.py",
    "whisper_words.py",
    "align_words.py",
    "make_ass.py",
    "beat_grid.py",
    "beat_this_grid.py",
    "clean_timing.py",
    "retime_echoes.py",
    "anchor_hooks.py",
    "beat_gate.py",
    "r.mjs",
    "make_srt.py",
    "PIL",
    "librosa",
    "numpy",
    "scipy",
    "soundfile",
    "demucs",
    "torch",
    "beat_this",
  ],
  remake_ingest: [
    "yt-dlp",
    "analyze_audio.py",
    "librosa",
    "numpy",
    "demucs",
    "beat_this",
    "sentence_transformers",
  ],
};
it.each(
  Object.entries(stages).flatMap(([stage, tools]) =>
    tools.map((tool) => [stage, tool] as const),
  ),
)("blocks %s before reservation without %s", async (stage, tool) => {
  fixture.missing = tool;
  vi.stubEnv("MDF_DESKTOP", "1");
  vi.stubEnv("MELLODIFAI_FONTS", "fonts");
  const ledger = recordingLedger();
  const send = vi.fn(async () => ({ result: "sent", items: { credit: 1 } }));
  await expect(
    withJobTools(stage, { video: "visualizer" }, () =>
      paidCall(ledger, "call", { credit: 1 }, send),
    ),
  ).rejects.toThrow(tool);
  expect(ledger.open).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
