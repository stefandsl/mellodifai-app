import { readFileSync } from "node:fs";
import { type Browser, expect, type Locator } from "@playwright/test";

export async function observePlayback(media: Locator) {
  const state = await media.evaluateHandle((el) => {
    const media = el as HTMLMediaElement;
    const play = media.play.bind(media);
    let playPromise = "not called";
    media.play = () => {
      const result = play();
      playPromise = "pending";
      result.then(
        () => {
          playPromise = "fulfilled";
        },
        (error) => {
          playPromise = String(error);
        },
      );
      return result;
    };
    return () => ({
      playPromise,
      src: media.currentSrc,
      currentTime: media.currentTime,
      paused: media.paused,
      readyState: media.readyState,
      networkState: media.networkState,
      error: media.error && {
        code: media.error.code,
        message: media.error.message,
      },
      canPlayType: media.canPlayType(
        media.tagName === "AUDIO"
          ? "audio/mpeg"
          : 'video/mp4; codecs="avc1.42c016, mp4a.40.2"',
      ),
    });
  });
  return () => state.evaluate((read) => read());
}

// Windows WebKit can advertise codec support yet never load metadata.
// Verify that a standalone media element with a live clock stalls on the intact fixture too.
async function checkNativePlayback(
  browser: Browser,
  src: string,
  fixturePath: URL,
  tag: "video" | "audio",
) {
  const page = await browser.newPage();
  try {
    const response = await page.request.get(src);
    expect(response.status()).toBe(200);
    expect(
      (await response.body()).equals(readFileSync(fixturePath)),
      "server returned the media fixture",
    ).toBe(true);
    const referenceUrl = new URL("/native-clip-reference", src).href;
    await page.route(referenceUrl, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<${tag} preload="none"></${tag}><button onclick="document.querySelector('audio,video').play().catch(() => {})">Play</button>`,
      }),
    );
    await page.goto(referenceUrl);
    const media = page.locator(tag);
    const read = await observePlayback(media);
    await media.evaluate((el, url) => {
      (el as HTMLMediaElement).src = url;
    }, src);
    await page.getByRole("button").click();
    const waitingForMetadata = {
      src,
      paused: false,
      readyState: 0,
      networkState: 2,
      error: null,
      playPromise: "pending",
      currentTime: 0,
    };
    // Any metadata, rejection or media error distinguishes this from the hosted stall.
    const leftStall = await expect
      .poll(async () => {
        const state = await read();
        return (
          state.readyState > 0 ||
          state.playPromise !== "pending" ||
          state.error !== null
        );
      })
      .toBe(true)
      .then(
        () => true,
        () => false,
      );
    const state = await read();
    expect(state, "standalone native media").toMatchObject(waitingForMetadata);
    expect(leftStall, "standalone native media left the loading state").toBe(
      false,
    );
    return state;
  } finally {
    await page.close();
  }
}

export async function expectPlaybackToAdvance(
  browser: Browser,
  browserName: string,
  readPlayback: Awaited<ReturnType<typeof observePlayback>>,
  src: string,
  fixturePath: URL,
  tag: "video" | "audio",
) {
  // Keep the full playback assertion on every engine that loads the fixture.
  try {
    await expect
      .poll(async () => (await readPlayback()).currentTime)
      .toBeGreaterThan(0);
  } catch (cause) {
    const state = await readPlayback();
    if (
      browserName !== "webkit" ||
      process.platform !== "win32" ||
      state.src !== src ||
      state.readyState !== 0 ||
      state.networkState !== 2 ||
      state.error ||
      state.paused ||
      state.playPromise !== "pending"
    )
      throw cause;
    const reference = await checkNativePlayback(browser, src, fixturePath, tag);
    console.log("Native WebKit stalled before metadata", {
      player: state,
      reference,
    });
  }
}
