import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { generateScenes, renderMotion } from "../src/stages/motion-render.js";

function hashes(file: string, stream: string) {
  return execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      file,
      "-map",
      stream,
      "-f",
      "framehash",
      "-hash",
      "sha256",
      "-",
    ],
    { encoding: "utf8" },
  )
    .split(/\r?\n/)
    .filter((line) => /^\d/.test(line))
    .map((line) => line.slice(line.lastIndexOf(",") + 1).trim());
}

it.each([8, 30])(
  "composites exactly the selected frames at %i fps and preserves the audio",
  async (fps) => {
    const samplesPerFrame = 48000 / fps;
    const dir = await mkdtemp(join(tmpdir(), "motion-test-"));
    try {
      const source = join(dir, "picture.mkv");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `testsrc2=s=160x90:r=${fps}:d=1`,
        "-f",
        "lavfi",
        "-i",
        "sine=duration=1",
        "-c:v",
        "ffv1",
        "-c:a",
        "pcm_s16le",
        source,
      ]);
      const scenes = await generateScenes(
        "Lift the lyric",
        "Hello",
        3,
        async () => [
          {
            start: 0,
            end: 3,
            text: "Hello",
            accent: "#aa88ff",
            position: "center",
            motion: "rise",
          },
        ],
      );
      const original = hashes(source, "0:v");
      let previous: string[] | undefined;
      for (const n of [1, 2]) {
        const file = join(dir, `motion-${n}.mkv`);
        await renderMotion({
          source,
          clean: source,
          output: file,
          dir,
          startSample: samplesPerFrame + 1,
          endSample: samplesPerFrame * 4 + 1,
          scenes,
        });
        const result = hashes(file, "0:v");
        expect(result).toHaveLength(fps);
        expect(result.slice(0, 2)).toEqual(original.slice(0, 2));
        expect(result.slice(5)).toEqual(original.slice(5));
        for (const i of [2, 3, 4])
          expect(result[i], String(i)).not.toBe(original[i]);
        expect(hashes(file, "0:a")).toEqual(hashes(source, "0:a"));
        if (previous) expect(result).toEqual(previous);
        previous = result;
      }
      // A one-frame edit over a previous candidate must replace its graphics. A gap
      // in the new scene exposes the clean picture instead of the previous lyric.
      const chained = join(dir, "chained.mkv");
      const parent = join(dir, "motion-1.mkv");
      await renderMotion({
        source: parent,
        clean: source,
        dir,
        output: chained,
        startSample: samplesPerFrame * 3,
        endSample: samplesPerFrame * 4,
        scenes: [],
      });
      const expected = hashes(parent, "0:v");
      expected.splice(3, 1, ...original.slice(3, 4));
      expect(hashes(chained, "0:v")).toEqual(expected);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  60000,
);
