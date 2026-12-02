import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, test } from "@playwright/test";
import { diffPngPixels } from "../../lib/site/judge/png-diff";

async function promptFor(chip: Locator) {
  const value = await chip.getAttribute("data-demo-prompt");
  if (!value) throw new Error("Missing example prompt");
  return value;
}

for (const pageName of ["login", "signup"]) {
  for (const width of [390, 1024, 1440])
    test(`${pageName} demos type all three edits and respect keyboard choice at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const now = Date.UTC(2026, 10, 29, 12);
      await page.clock.install({ time: now });
      // Pause ahead of the install time: on a slow runner the clock has already
      // moved past `now` by the time pauseAt runs, which throws.
      await page.clock.pauseAt(now + 60_000);
      await page.goto(`/${pageName}`);
      const chips = page.locator("[data-demo-prompt]");
      const typed = page.locator("[data-typing]");
      for (let i = 0; i < 3; i++) {
        const prompt = await promptFor(chips.nth(i));
        await page.clock.runFor(prompt.length * 42);
        await expect(typed).toHaveText(prompt);
        await expect(chips.nth(i)).toHaveAttribute("aria-pressed", "true");
        await page.clock.runFor(3200);
      }
      await chips.nth(1).focus();
      await page.keyboard.press("Enter");
      await page.clock.runFor(12000);
      await expect(typed).toHaveText(await promptFor(chips.nth(1)));
    });
  test(`${pageName} places the demo first at 390 and exposes accessible controls`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${pageName}?next=%2Flibrary`);
    const demo = page.locator(".auth-demo");
    const chip = demo.locator("button").last();
    // WebKit's default Tab navigation skips ordinary links.
    if (browserName !== "webkit") {
      await page.keyboard.press("Tab");
      await expect(page.locator(".auth-mobile-brand a")).toBeFocused();
    }
    for (const button of await demo.getByRole("button").all()) {
      await page.keyboard.press("Tab");
      await expect(button).toBeFocused();
    }
    await page.keyboard.press("Space");
    await expect(page.locator("[data-typing]")).toHaveText(
      await promptFor(chip),
    );
    if (pageName === "login" || browserName !== "webkit") {
      await page.keyboard.press("Tab");
      await expect(
        page.locator(".auth-pane :is(input, a):visible").first(),
      ).toBeFocused();
    }
    const bottom = await demo.evaluate(
      (el) => el.getBoundingClientRect().bottom,
    );
    expect(
      await page.locator("h1").evaluate((el) => el.getBoundingClientRect().top),
    ).toBeGreaterThanOrEqual(bottom);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
    await expect(page.locator("form")).toHaveCount(
      pageName === "signup" ? 0 : 1,
    );
    await expect(page.locator("[data-auth-switch]")).toHaveAttribute(
      "href",
      `${pageName === "signup" ? "/login" : "/signup"}?next=%2Flibrary`,
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

for (const path of ["/login", "/signup"]) {
  for (const width of [390, 1440]) {
    test(`${path} at ${width} keeps reduced-motion pixels stable after fonts settle`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(path);
      await page.waitForFunction(
        () =>
          !!document.querySelector<HTMLLinkElement>("link[data-site-fonts]")
            ?.sheet,
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
      });
      const demo = page.locator(".auth-demo");
      const before = await demo.screenshot({ animations: "allow" });
      await page.waitForTimeout(3600);
      const after = await demo.screenshot({ animations: "allow" });
      expect(diffPngPixels(before, after, []).changedPixels).toBe(0);
      const issues = (
        await new AxeBuilder({ page }).analyze()
      ).violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious",
      );
      expect(issues.map((v) => v.id)).toEqual([]);
    });
  }
}

for (const path of ["/login", "/signup"]) {
  for (const width of [320, 390, 1440]) {
    test(`${path} at ${width} never cuts demo words mid-word or clips the demo card`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const now = Date.UTC(2026, 10, 29, 12);
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 60_000);
      await page.goto(path);
      const chip = page.locator("[data-demo-prompt]").first();
      const prompt = await promptFor(chip);
      const allowed = new Set<string>([""]);
      for (const match of prompt.matchAll(/\S+/gu)) {
        allowed.add(prompt.slice(0, (match.index ?? 0) + match[0].length));
      }
      const typed = page.locator("[data-typing]");
      for (let elapsed = 0; elapsed <= prompt.length * 42; elapsed += 126) {
        const text = (await typed.textContent()) ?? "";
        expect(allowed.has(text)).toBe(true);
        await page.clock.runFor(126);
      }
      await expect(typed).toHaveText(prompt);
      const overflow = await page.evaluate(() => {
        const composer = document.querySelector(".auth-composer");
        const p = document.querySelector("[data-typing]");
        if (!composer || !p) return { missing: true };
        return {
          missing: false,
          docOverflow: document.documentElement.scrollWidth > window.innerWidth,
          composerOverflowX: composer.scrollWidth > composer.clientWidth,
          pOverflowX: p.scrollWidth > p.clientWidth,
        };
      });
      expect(overflow).toEqual({
        missing: false,
        docOverflow: false,
        composerOverflowX: false,
        pOverflowX: false,
      });
    });
  }
}
