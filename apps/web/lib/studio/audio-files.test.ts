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
    expect(
      await audioSeconds(new Blob([new Uint8Array(bytes)])),
    ).toBeGreaterThan(0);
  },
);
