import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { errors, webkit } from "@playwright/test";

// Use a local file to distinguish host media failures from studio routing or authentication.
const reference = pathToFileURL(process.argv[2]);
const referencePage = new URL("webkit-audio-check.html", reference);
await writeFile(
  referencePage,
  '<button>Play</button><audio src="webkit-audio-check.wav" preload="auto"></audio>',
);
const browser = await webkit.launch();
try {
  const page = await browser.newPage();
  await page.goto(referencePage.href, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const audio = document.querySelector("audio");
    document.querySelector("button").onclick = () => {
      void audio.play().catch((error) => {
        audio.dataset.playError = error.name;
      });
    };
  });
  await page.getByRole("button", { name: "Play" }).click();
  try {
    await page.waitForFunction(
      () => document.querySelector("audio").currentTime > 0,
      undefined,
      { timeout: 5000 },
    );
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    process.exitCode = 2;
  } finally {
    console.log(
      "WebKit reference WAV",
      await page.locator("audio").evaluate((audio) => ({
        supportedType: audio.canPlayType("audio/wav"),
        duration: audio.duration,
        time: audio.currentTime,
        ready: audio.readyState,
        error: audio.error?.code,
        playError: audio.dataset.playError,
      })),
    );
  }
} finally {
  await browser.close();
}
