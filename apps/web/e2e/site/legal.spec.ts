import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import drafts from "../../../../content/legal/drafts.json" with {
  type: "json",
};
import { cleanRoom } from "../../lib/site/judge/clean-room";
import {
  compareLayout,
  type LayoutRef,
  measureLayoutInPage,
} from "../../lib/site/judge/likeness";
import { collectPageText } from "../../lib/site/judge/page-text";

for (const slug of ["privacy", "terms"] as const) {
  test(`${slug} describes the document in each locale`, async ({
    page,
    baseURL,
  }) => {
    for (const lang of ["it", "en"] as const) {
      await page.context().addCookies([
        {
          name: "mellodifai_lang",
          value: lang,
          url: baseURL ?? "http://127.0.0.1",
        },
      ]);
      await page.goto(`/${slug}`);
      const summary = drafts[lang][slug].description;
      expect(summary).toBeTruthy();
      expect(summary).not.toBe(drafts[lang].banner);
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        "content",
        summary,
      );
    }
  });
  test.describe(`${slug} without JavaScript`, () => {
    test.use({ javaScriptEnabled: false });
    for (const width of [390, 1024, 1440]) {
      test(`draft, outline and keyboard navigation at ${width}`, async ({
        page,
        baseURL,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        for (const lang of ["it", "en"] as const) {
          await page.context().addCookies([
            {
              name: "mellodifai_lang",
              value: lang,
              url: baseURL ?? "http://127.0.0.1",
            },
          ]);
          const response = await page.goto(`/${slug}`);
          expect(response?.status()).toBe(200);
          const copy = drafts[lang];
          await expect(page.locator("html")).toHaveAttribute("lang", lang);
          await expect(page.locator("h1")).toHaveText(copy[slug].title);
          await expect(
            page.getByText(copy.banner, { exact: true }),
          ).toBeInViewport();
          await expect(page.locator("article h2")).toHaveText(
            copy[slug].sections.map(([heading]) => heading),
          );
          expect(
            await page
              .locator("h1,h2,h3,h4,h5,h6")
              .evaluateAll((nodes) =>
                nodes
                  .map((n) => Number(n.tagName.slice(1)))
                  .every((level, i, levels) =>
                    i === 0 ? level === 1 : level <= levels[i - 1] + 1,
                  ),
              ),
          ).toBe(true);
          for (const other of ["privacy", "terms"])
            await expect(
              page.locator(`footer a[href="/${other}"]`),
            ).toBeVisible();
          const link = page
            .getByRole("navigation", { name: copy.contents })
            .getByRole("link")
            .last();
          await link.focus();
          await page.keyboard.press("Enter");
          await expect(page.locator("article h2").last()).toBeFocused();
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBe(width);
        }
      });
    }
  });

  test(`${slug} geometry follows the study at three widths`, async ({
    page,
  }) => {
    const reference: LayoutRef = JSON.parse(
      readFileSync(
        join(import.meta.dirname, "layout-ref", `${slug}.json`),
        "utf8",
      ),
    );
    const candidate: LayoutRef = { sections: reference.sections, widths: {} };
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/${slug}`);
      await page.waitForFunction(() =>
        Boolean(
          document.querySelector<HTMLLinkElement>(
            'link[data-site-fonts="true"]',
          )?.sheet,
        ),
      );
      await page.evaluate(() => document.fonts.ready);
      candidate.widths[String(width)] = await page.evaluate(
        measureLayoutInPage,
        { names: reference.sections, width },
      );
    }
    expect(compareLayout(reference, candidate, { stepPx: 4 }).failures).toEqual(
      [],
    );
  });

  for (const width of [390, 1440]) {
    test(`${slug} accessibility in reading and menu states at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/${slug}`);
      await expect(page.locator(".site-header")).toHaveAttribute(
        "data-scrolled",
        "false",
      );
      const violations = async () =>
        (await new AxeBuilder({ page }).analyze()).violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => v.id);
      expect(await violations()).toEqual([]);
      const trigger = page.locator(
        width === 390 ? ".site-menu__open" : "[data-site-agents-menu] button",
      );
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(
        page.locator(width === 390 ? "dialog[open]" : "#site-agents-popover"),
      ).toBeVisible();
      expect(await violations()).toEqual([]);
    });
  }

  test(`${slug} rendered copy passes the clean-room judge`, async ({
    page,
    baseURL,
  }) => {
    const folder =
      process.env.SITE_TEXT_CAPTURE ??
      "E:/mellodifai/research/2026-11-20/cardboard/text-capture";
    test.skip(!existsSync(folder), "Local study text comparison");
    const reference = readdirSync(folder).flatMap(
      (file) =>
        JSON.parse(readFileSync(join(folder, file), "utf8"))
          .strings as string[],
    );
    for (const lang of ["it", "en"]) {
      await page.context().addCookies([
        {
          name: "mellodifai_lang",
          value: lang,
          url: baseURL ?? "http://127.0.0.1",
        },
      ]);
      await page.goto(`/${slug}`);
      const ours = await page.evaluate(collectPageText, undefined);
      const result = cleanRoom({ ours, reference });
      expect([...result.sharedRuns, ...result.equalStrings]).toEqual([]);
    }
  });
}
