import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { spliceArgs } from "../src/stages/audio-util.js";

it.each([
  [12001, 65003],
  [0, 65003],
  [12001, 96000],
  [0, 96000],
  [12003, 12004],
])("preserves PCM hashes outside sample frames [%i, %i)", (start, end) => {
  const dir = mkdtempSync(join(tmpdir(), "range-splice-"));
  try {
    const song = join(dir, "song.flac");
    const part = join(dir, "alternative.flac");
    const out = join(dir, "out.flac");
    const ff = (args: string[]) =>
      execFileSync("ffmpeg", ["-loglevel", "error", ...args]);
    for (const [frequency, path] of [
      [220, song],
      [521, part],
    ] as const) {
      ff([
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=${frequency}:sample_rate=48000:duration=2`,
        "-ac",
        "2",
        path,
      ]);
    }
    ff(
      spliceArgs(song, part, out, {
        start: start / 48000,
        end: end / 48000,
        duration: 2,
        offset: 0,
        crossfade: 0.125,
        bpm: 120,
        gainDb: 0,
      }),
    );
    const pcm = (path: string) => ff(["-i", path, "-f", "s16le", "-"]);
    const a = pcm(song);
    const b = pcm(out);
    const hash = (bytes: Buffer) =>
      createHash("sha256").update(bytes).digest("hex");
    expect(b.length).toBe(a.length);
    expect(hash(b.subarray(0, start * 4))).toBe(hash(a.subarray(0, start * 4)));
    expect(hash(b.subarray(end * 4))).toBe(hash(a.subarray(end * 4)));
    expect(hash(b.subarray(start * 4, end * 4))).not.toBe(
      hash(a.subarray(start * 4, end * 4)),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
