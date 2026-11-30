import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { chromium, expect, test } from "@playwright/test";

const lighthouse = createRequire(import.meta.url).resolve(
  "lighthouse/cli/index.js",
);
const run = promisify(execFile);
const median = (values: number[]) => values.sort((a, b) => a - b)[1];

for (const preset of ["mobile", "desktop"]) {
  test(`recipe editor Lighthouse ${preset}`, async ({
    baseURL,
    browserName,
  }, info) => {
    test.skip(
      process.env.SITE_LIGHTHOUSE !== "1" || browserName !== "chromium",
    );
    test.setTimeout(240_000);
    const scores = {
      performance: [] as number[],
      accessibility: [] as number[],
      lcp: [] as number[],
      cls: [] as number[],
    };
    for (let i = 1; i <= 3; i++) {
      const report = info.outputPath(`${preset}-${i}.json`);
      await run(
        process.execPath,
        [
          lighthouse,
          `${baseURL}/recipes/group-chat-ballad/try`,
          ...(preset === "desktop" ? ["--preset=desktop"] : []),
          "--only-categories=performance,accessibility",
          "--output=json",
          `--output-path=${report}`,
          "--chrome-flags=--headless",
          "--quiet",
        ],
        {
          env: { ...process.env, CHROME_PATH: chromium.executablePath() },
          timeout: 65_000,
        },
      );
      const { categories, audits, runtimeError } = JSON.parse(
        await readFile(report, "utf8"),
      );
      expect(runtimeError).toBeUndefined();
      scores.performance.push(categories.performance.score * 100);
      scores.accessibility.push(categories.accessibility.score * 100);
      scores.lcp.push(audits["largest-contentful-paint"].numericValue);
      scores.cls.push(audits["cumulative-layout-shift"].numericValue);
    }
    console.log(preset, scores);
    expect(median(scores.performance)).toBeGreaterThanOrEqual(95);
    expect(median(scores.accessibility)).toBe(100);
    expect(median(scores.lcp)).toBeLessThan(1200);
    expect(median(scores.cls)).toBeLessThan(0.05);
  });
}
