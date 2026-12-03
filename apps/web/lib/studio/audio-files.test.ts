// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { audioSeconds } from "./audio-files";

it.each(["club-tempo-lift/source.mp3", "group-chat-ballad/preview.wav"])(
  "validates the encoded audio in %s without a browser decoder",
  async (asset) => {
    const bytes = await readFile(
      new URL("../../public/site/recipes/" + asset, import.meta.url),
    );
    const seconds = await audioSeconds(new Blob([new Uint8Array(bytes)]));
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBe(Number(seconds?.toFixed(2)));
  },
);

it("defers unfamiliar binary audio to ffprobe and rejects disguised text", async () => {
  const { inspectAudio } = await import("./audio-files");
  expect(await inspectAudio(new Blob(["fake music"]))).toBeNull();
  const mp3 = await readFile(
    new URL(
      "../../public/site/recipes/club-tempo-lift/source.mp3",
      import.meta.url,
    ),
  );
  expect(
    await inspectAudio(new Blob([new Uint8Array(8192), new Uint8Array(mp3)])),
  ).not.toBeNull();
  expect(
    await inspectAudio(new Blob([Uint8Array.of(0xff, 0xf1, 0x50, 0x80)])),
  ).not.toBeNull();
});

it.each(["adpcm.wav", "adts.mp3", "layer2.mp3"])(
  "allows ffprobe-readable %s",
  async (name) => {
    const { inspectAudio } = await import("./audio-files");
    const bytes = await readFile(
      new URL("./test-audio/" + name, import.meta.url),
    );
    expect(
      await inspectAudio(new Blob([new Uint8Array(bytes)])),
    ).not.toBeNull();
    if (name.endsWith(".wav")) {
      bytes.writeUInt32LE(0, bytes.indexOf("data") + 4);
      expect(
        await inspectAudio(new Blob([new Uint8Array(bytes)])),
      ).not.toBeNull();
    }
  },
);

it.each([
  ["Windows-1252", [0x63, 0x61, 0x66, 0xe9]],
  ["UTF-16 without BOM", [65, 0, 98, 0, 99, 0, 46, 0]],
  ["UTF-16LE", [0xff, 0xfe, 0x61, 0]],
  ["UTF-16BE", [0xfe, 0xff, 0, 0x61]],
  ["PDF", [37, 80, 68, 70, 45, 0, 255]],
  ["JPEG", [255, 216, 255, 224, 0]],
] as const)("rejects %s disguised as MP3", async (_, bytes) => {
  const { inspectAudio } = await import("./audio-files");
  expect(await inspectAudio(new Blob([Uint8Array.from(bytes)]))).toBeNull();
});
