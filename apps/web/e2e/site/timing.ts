import { expect, type Page } from "@playwright/test";

export async function pauseClockBeforeLoad(page: Page) {
  const start = Date.UTC(2026, 10, 28);
  await page.clock.install({ time: start });
  // pauseAt must still be in the future if the driver stalls after install.
  await page.clock.pauseAt(start + 60_000);
}

export async function expectNoRunningAnimations(page: Page) {
  const running = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter((animation) => animation.playState === "running").length,
  );
  expect(running, "running animations under reduced motion").toBe(0);
}

export async function settleDeferredFonts(page: Page) {
  // The shell loads the stylesheet after paint, with a 600 ms fallback.
  await page.clock.runFor(650);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          document.querySelector<HTMLLinkElement>(
            'link[data-site-fonts="true"]',
          )?.sheet,
        ),
      ),
    )
    .toBe(true);
  await page.evaluate(() => document.fonts.ready);
  await page.clock.runFor(32);
  await page.evaluate(() => document.fonts.ready);
}

export async function holdFontRequests(page: Page, pattern: RegExp | string) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested = false;
  await page.route(pattern, async (route) => {
    requested = true;
    await held;
    await route.continue();
  });
  return {
    async waitForRequest() {
      // The module can load after DOMContentLoaded. Step its after-paint callbacks
      // until the browser actually requests the resource under test.
      await expect
        .poll(async () => {
          await page.clock.runFor(50);
          return requested;
        })
        .toBe(true);
    },
    release,
  };
}

export function sampleMarquee(page: Page) {
  return page.evaluate(() => {
    const left = (row: number) => {
      const card = document.querySelector(
        `[data-marquee-row="${row}"] [data-marquee-copy="0"] .site-show__card`,
      );
      if (!card) throw new Error(`Missing marquee card in row ${row}`);
      return card.getBoundingClientRect().left;
    };
    return { row0: left(0), row1: left(1), t: performance.now() };
  });
}

export async function expectMarqueeMotion(page: Page) {
  await page.clock.runFor(50);
  const before = await sampleMarquee(page);
  await page.clock.runFor(1500);
  const after = await sampleMarquee(page);
  const seconds = (after.t - before.t) / 1000;
  expect(seconds).toBe(1.5);
  const leftwardSpeed = (before.row0 - after.row0) / seconds;
  const rightwardSpeed = (after.row1 - before.row1) / seconds;
  for (const speed of [leftwardSpeed, rightwardSpeed]) {
    expect(speed).toBeGreaterThanOrEqual(28);
    expect(speed).toBeLessThanOrEqual(36);
  }
}
