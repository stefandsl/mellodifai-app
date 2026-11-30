import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Request, test } from "@playwright/test";
import fixtures from "../../lib/site/editor-fixtures.json" with {
  type: "json",
};

import { expectPlaybackToAdvance, observePlayback } from "./native-playback";

const slug = "group-chat-ballad";
const fixture = fixtures[slug];

async function openEditor(page: Page) {
  const pending = new Set<Request>();
  const started = (request: Request) => pending.add(request);
  const ended = (request: Request) => pending.delete(request);
  page.on("request", started);
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  try {
    // Keep the document alive long enough to inspect it after a navigation timeout.
    await page.goto(`/recipes/${slug}/try`, { timeout: 75_000 });
  } catch (cause) {
    const requests = Array.from(pending, (req) => ({
      url: req.url(),
      type: req.resourceType(),
    }));
    const media = await page.locator("audio,video").evaluateAll((elements) =>
      elements.map((el) => {
        const m = el as HTMLMediaElement;
        return {
          src: m.currentSrc || m.getAttribute("src"),
          preload: m.preload,
          readyState: m.readyState,
          networkState: m.networkState,
        };
      }),
    );
    throw new Error(
      `Editor load failed: ${JSON.stringify({ requests, media })}`,
      { cause },
    );
  } finally {
    page.off("request", started);
    page.off("requestfinished", ended);
    page.off("requestfailed", ended);
  }
}

for (const width of [390, 1024, 1440]) {
  test(`audition the recorded substitution at ${width}px without writes or provider traffic`, async ({
    page,
    baseURL,
    browser,
    browserName,
    context,
  }) => {
    if (!baseURL) throw new Error("Missing site origin");
    await context.addCookies([
      { name: "mellodifai_lang", value: "en", url: baseURL },
    ]);
    await page.setViewportSize({ width, height: 900 });
    const unexpected: string[] = [];
    await context.route("**/*", async (route) => {
      const req = route.request();
      if (
        new URL(req.url()).origin !== new URL(baseURL).origin ||
        !["GET", "HEAD"].includes(req.method())
      ) {
        unexpected.push(`${req.method()} ${req.url()}`);
        return route.abort();
      }
      return route.continue();
    });
    await openEditor(page);
    await expect(page.getByText("Example. No credits used.")).toBeVisible();
    const steps = page.locator(".example-steps li");
    await expect(steps).toHaveCount(5);
    for (const [index, { state, ms }] of Object.values(
      fixture.steps,
    ).entries()) {
      await expect(steps.nth(index)).toContainText(
        state === "skipped" ? "Skipped" : "Completed",
      );
      await expect(steps.nth(index).locator("time")).toHaveText(`${ms} ms`);
    }
    const audio = page.locator("audio");
    await expect(audio).toHaveJSProperty("paused", true);
    await expect(audio).toHaveAttribute("preload", "none");
    expect(await audio.getAttribute("src")).toBeNull();
    await expect(audio).toHaveJSProperty("networkState", 0);
    const replace = page.getByRole("button", { name: "Replace with note" });
    await expect(replace).toBeDisabled();
    const word = page.getByRole("button", { name: "heart", exact: true });
    await page.waitForFunction(() =>
      document.querySelector(".site-header")?.hasAttribute("data-scrolled"),
    );
    const readPlayback = await observePlayback(audio);
    await word.focus();
    await page.keyboard.press("Space");
    await expect(word).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Tab");
    await expect(replace).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("status").filter({ hasText: "Rewritten take ready." }),
    ).toBeVisible();
    await expect(audio).toHaveAttribute(
      "src",
      `/site/recipes/${slug}/rewrite.mp3`,
    );
    const path = `/site/recipes/${slug}/rewrite.mp3`;
    await expectPlaybackToAdvance(
      browser,
      browserName,
      readPlayback,
      new URL(path, baseURL).href,
      new URL(`../../public${path}`, import.meta.url),
      "audio",
    );
    const restore = page.getByRole("button", { name: "Restore original" });
    await expect(page.locator("[data-word]")).toHaveText(fixture.replacement);
    await expect(restore).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(word).toBeFocused();
    expect(await audio.getAttribute("src")).toBeNull();
    await expect(audio).toHaveJSProperty("paused", true);
    await page
      .getByRole("button", { name: "Play original take" })
      .press("Enter");
    await expect(audio).toHaveAttribute(
      "src",
      `/site/recipes/${slug}/source.mp3`,
    );
    await expect(audio).toBeVisible();
    await expect(audio).toHaveJSProperty("paused", false);
    expect(unexpected).toEqual([]);
  });
}
test("a rejected playback request is announced and the original can be restored", async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing site origin");
  await context.addCookies([
    { name: "mellodifai_lang", value: "en", url: baseURL },
  ]);
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () =>
      Promise.reject(
        new DOMException("Playback is blocked", "NotAllowedError"),
      );
  });
  await openEditor(page);
  await expect(page.locator(".site-header")).toHaveAttribute(
    "data-scrolled",
    "false",
  );
  await page.getByRole("button", { name: "heart" }).press("Enter");
  await page.getByRole("button", { name: "Replace with note" }).press("Enter");
  const status = page.locator("[data-example-panel] [role=status]");
  await expect(status).toHaveText("Playback failed.");
  await page.getByRole("button", { name: "Restore original" }).press("Enter");
  await expect(status).toHaveText("Original take ready.");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the original recording is available on demand", async ({
    page,
    baseURL,
    context,
  }) => {
    if (!baseURL) throw new Error("Missing site origin");
    await context.addCookies([
      { name: "mellodifai_lang", value: "en", url: baseURL },
    ]);
    await openEditor(page);
    const link = page.getByRole("link", { name: "Play original take" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute(
      "href",
      `/site/recipes/${slug}/source.mp3`,
    );
    expect(await page.locator("audio").getAttribute("src")).toBeNull();
  });
});

for (const width of [390, 1440]) {
  test(`accessible editor and header menu at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openEditor(page);
    const check = async () =>
      expect(
        (await new AxeBuilder({ page }).analyze()).violations.filter(
          (v) => v.impact === "critical" || v.impact === "serious",
        ),
      ).toEqual([]);
    await check();
    const menu = page.locator(
      width === 390 ? ".site-menu__open" : "[data-site-agents-menu] button",
    );
    await menu.press("Enter");
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await check();
  });
}
