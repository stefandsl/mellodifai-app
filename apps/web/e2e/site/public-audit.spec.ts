import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import { chromium, expect } from "@playwright/test";
import { AGENTS } from "../../lib/site/nav";
import { publicDirectory } from "../../lib/site/public-directory";
import { edgeTest as test } from "./edge-fixture";

// Explicit release gate on the production build with a cold Chrome profile per sample.
if (process.env.SITE_RELEASE_AUDIT === "1") {
  const routes = [
    ...publicDirectory().map(({ url }) => new URL(url).pathname),
    "/recipes?view=grid",
    ...AGENTS.map((agent) => `/agents?agent=${agent}`),
    "/unpublished-page",
  ];
  const cli = createRequire(import.meta.url).resolve("lighthouse/cli/index.js");
  const run = promisify(execFile);
  for (const route of routes) {
    test(`release audit ${route}`, async ({ page, baseURL, browserName }) => {
      test.skip(browserName !== "chromium");
      test.setTimeout(240_000);
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect((await page.goto(route))?.status()).toBe(
          route === "/unpublished-page" ? 404 : 200,
        );
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(
          violations.filter(
            (v) => v.impact === "serious" || v.impact === "critical",
          ),
          route,
        ).toEqual([]);
      }
      for (const preset of ["mobile", "desktop"]) {
        const samples: number[][] = [];
        for (let i = 0; i < 3; i++) {
          const { stdout } = await run(
            process.execPath,
            [
              cli,
              new URL(route, baseURL).href,
              ...(preset === "desktop" ? ["--preset=desktop"] : []),
              ...(route === "/unpublished-page"
                ? ["--ignore-status-code"]
                : []),
              "--only-categories=performance,accessibility",
              "--quiet",
              "--output=json",
              "--output-path=stdout",
              "--chrome-flags=--headless --disable-gpu --no-first-run",
            ],
            {
              env: { ...process.env, CHROME_PATH: chromium.executablePath() },
              maxBuffer: 32_000_000,
              timeout: 90_000,
            },
          );
          const result = JSON.parse(stdout);
          expect(result.runtimeError).toBeUndefined();
          expect(result.finalDisplayedUrl).toBe(new URL(route, baseURL).href);
          const lcp = result.audits["largest-contentful-paint"].numericValue;
          if (lcp >= 1200) {
            const details =
              result.audits["largest-contentful-paint-element"]?.details;
            await test.info().attach(`${preset}-lcp-${i + 1}.json`, {
              contentType: "application/json",
              body: JSON.stringify({
                route,
                lcp,
                fcp: result.audits["first-contentful-paint"].numericValue,
                element: details?.items?.[0]?.items?.[0]?.node?.snippet,
                phases: details?.items?.[1]?.items,
              }),
            });
          }
          samples.push([
            result.categories.performance.score * 100,
            result.categories.accessibility.score * 100,
            lcp,
            result.audits["cumulative-layout-shift"].numericValue,
          ]);
        }
        const median = samples[0].map(
          (_, i) => samples.map((s) => s[i]).sort((a, b) => a - b)[1],
        );
        console.log(route, preset, median);
        expect.soft(median[0], preset).toBeGreaterThanOrEqual(95);
        expect.soft(median[1], preset).toBe(100);
        expect.soft(median[2], preset).toBeLessThan(1200);
        expect.soft(median[3], preset).toBeLessThan(0.05);
      }
    });
  }
}
