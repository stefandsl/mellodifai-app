import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { cleanRoom } from "../../lib/site/judge/clean-room";
import { collectPageText } from "../../lib/site/judge/page-text";
import { diffPngPixels } from "../../lib/site/judge/png-diff";

const guides = [
  "remake-from-youtube",
  "rewrite-lyrics",
  "voice-and-stems",
  "lyric-video",
  "publish-youtube",
  "connect-agents",
];
const article = "/learn/remake-from-youtube";

test("guide copy passes the clean-room judge in both locales", async ({
  page,
  baseURL,
  browserName,
}) => {
  const dir =
    process.env.SITE_TEXT_CAPTURE ??
    "E:/mellodifai/research/2026-11-20/cardboard/text-capture";
  test.skip(
    browserName !== "chromium" || !existsSync(dir),
    "Local reference text is required",
  );
  const reference = readdirSync(dir).flatMap(
    (file) =>
      (
        JSON.parse(readFileSync(join(dir, file), "utf8")) as {
          strings: string[];
        }
      ).strings,
  );
  const ours: string[] = [];
  for (const lang of ["it", "en"]) {
    await page.context().addCookies([
      {
        name: "mellodifai_lang",
        value: lang,
        url: baseURL ?? "http://127.0.0.1",
      },
    ]);
    for (const path of ["/learn", ...guides.map((slug) => `/learn/${slug}`)]) {
      await page.goto(path);
      ours.push(...(await page.evaluate(collectPageText, undefined)));
    }
  }
  const hits = cleanRoom({ reference, ours, allow: ["Notifications alt+T"] });
  expect(
    [...hits.sharedRuns, ...hits.equalStrings].map((hit) => hit.match),
  ).toEqual([]);
});

for (const path of ["/learn", article]) {
  test(`reduced motion keeps the cover stable after deferred fonts on ${path}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: new Date(2026, 0, 1, 12) });
    await page.clock.pauseAt(new Date(2026, 0, 1, 12, 1));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requested = page.waitForRequest((request) =>
      request.url().includes("/site/fonts/"),
    );
    await page.route("**/site/fonts/**", async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto(path);
    await page.clock.runFor(1000);
    try {
      await requested;
    } finally {
      release();
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const cover = page.locator("main img").first();
    await cover.evaluate((el) => (el as HTMLImageElement).decode());
    const first = await cover.screenshot();
    await page.clock.runFor(3000);
    expect(diffPngPixels(first, await cover.screenshot()).changedPixels).toBe(
      0,
    );
  });
}

test("sidebar activation moves focus into the guide and preserves tab order", async ({
  page,
}) => {
  await page.goto(article);
  const link = page
    .locator(".site-docs-sidebar__nav [data-docs-heading-link]")
    .last();
  const heading = page.locator(".site-prose [data-docs-heading]").last();
  await link.press("Enter");
  await expect(heading).toBeFocused();
  await expect(heading).toHaveAttribute("tabindex", "-1");
  await expect(heading).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Tab");
  await expect(
    page.locator(".site-prose [data-copy-button]").first(),
  ).toBeFocused();

  await link.click();
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS("outline-style", "none");
});

for (const width of [1440, 1024, 390]) {
  test.describe(`guides at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 768 } });
    test("index, every article and its adjacent guides", async ({ page }) => {
      await page.goto("/learn");
      await expect(page.locator("h1")).toHaveCount(1);
      for (const [i, slug] of guides.entries()) {
        const card = page.locator(`main a[href="/learn/${slug}"]`).first();
        await card.press("Enter");
        await expect(page).toHaveURL(new RegExp(`/learn/${slug}$`));
        await expect(
          page.locator(".site-docs-sidebar__nav [aria-current=page]"),
        ).toHaveAttribute("href", `/learn/${slug}`);
        await expect(page.locator(".site-prose strong").first()).toBeVisible();
        await expect(page.locator("article")).toHaveAttribute("lang", "it");
        await expect(page.locator("article > header")).toHaveAttribute(
          "lang",
          "it",
        );
        const outline = await page
          .locator("main :is(h1,h2,h3,h4,h5,h6)")
          .evaluateAll((nodes) => nodes.map((n) => Number(n.tagName.slice(1))));
        expect(outline.filter((level) => level === 1)).toHaveLength(1);
        expect(outline[0]).toBe(1);
        expect(
          outline.every((n, j) => j === 0 || n <= outline[j - 1] + 1),
        ).toBe(true);
        for (const [selector, neighbor] of [
          ["prev", guides[i - 1]],
          ["next", guides[i + 1]],
        ] as const) {
          const link = page.locator(`[data-learn-${selector}]`);
          if (neighbor)
            await expect(link).toHaveAttribute("href", `/learn/${neighbor}`);
          else await expect(link).toHaveCount(0);
        }
        await page.locator("[data-learn-all]").press("Enter");
      }
      expect((await page.goto("/learn/unpublished-guide"))?.status()).toBe(404);
      await expect(page.locator("h1")).toBeVisible();
    });
    test("heading navigation follows the keyboard and scrolling; copying announces success", async ({
      page,
    }) => {
      await page.goto(article);
      const drawer = page.locator("[data-docs-drawer]");
      const toggle = page.locator("[data-docs-drawer-toggle]");
      const nav =
        width === 390 ? drawer : page.locator(".site-docs-sidebar__nav");
      if (width === 390) {
        await toggle.press("Enter");
        await expect(drawer.locator("button")).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(drawer.locator("a[href]").last()).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(drawer.locator("button")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(toggle).toBeFocused();
        await toggle.press("Enter");
      }
      const second = nav.locator("[data-docs-heading-link]").nth(1);
      await second.press("Enter");
      await expect(second).toHaveAttribute("aria-current", "location");
      const target = await second.evaluate((el: HTMLAnchorElement) => el.hash);
      expect(new URL(page.url()).hash).toBe(target);
      await expect(page.locator(target)).toBeFocused();
      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
      await expect(
        nav.locator("[data-docs-heading-link]").last(),
      ).toHaveAttribute("aria-current", "location");
      const copy = page.locator("[data-copy-button]").last();
      const expected = await copy.getAttribute("data-copy-text");
      expect(expected).toBeTruthy();
      await page.evaluate(() => {
        // Observe the payload only after the browser completes a real write.
        const write = navigator.clipboard.writeText.bind(navigator.clipboard);
        navigator.clipboard.writeText = async (text) => {
          await write(text);
          document.body.dataset.clipboardWrite = text;
        };
        const exec = document.execCommand.bind(document);
        document.execCommand = (command, ...args) => {
          const field = document.activeElement;
          const ok = exec(command, ...args);
          if (ok && command === "copy" && field instanceof HTMLTextAreaElement)
            document.body.dataset.clipboardWrite = field.value.slice(
              field.selectionStart,
              field.selectionEnd,
            );
          return ok;
        };
      });
      await copy.press("Enter");
      await expect(copy).toHaveAttribute("data-copied", "true");
      await expect(page.locator("body")).toHaveAttribute(
        "data-clipboard-write",
        expected ?? "",
      );
      await expect(page.locator("[data-learn-status]")).toContainText(
        (await copy.getAttribute("data-copy-label")) ?? "",
      );
      const speed = page.locator("[data-clip-speed]");
      const before = await speed.textContent();
      await speed.press("Enter");
      await expect(speed).not.toHaveText(before ?? "");
    });
    if (width !== 1024)
      test("accessible index and article in closed and open states", async ({
        page,
      }) => {
        for (const path of ["/learn", article]) {
          await page.goto(path);
          for (const open of width === 390 ? [false, true] : [false]) {
            if (open)
              await page.locator("[data-docs-drawer-toggle]").press("Enter");
            const { violations } = await new AxeBuilder({ page }).analyze();
            expect(
              violations.filter(
                (v) => v.impact === "serious" || v.impact === "critical",
              ),
            ).toEqual([]);
          }
        }
      });
  });
}
