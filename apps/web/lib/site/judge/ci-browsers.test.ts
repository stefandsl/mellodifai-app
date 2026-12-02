import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// CI splits studio and public site browser checks across a per-browser matrix, so CI must
// declare, install, and run every engine listed in playwright.site.config.ts with isolated ports.
const WEB = join(import.meta.dirname, "../../..");

it("CI installs and runs every browser the site and studio suites target", () => {
  const config = readFileSync(join(WEB, "playwright.site.config.ts"), "utf8");
  const engines = [
    ...config.matchAll(/name: "(chromium|firefox|webkit)"/gu),
  ].map((m) => m[1]);
  expect(engines).toEqual(["chromium", "firefox", "webkit"]);

  const ci = readFileSync(join(WEB, "../../.github/workflows/ci.yml"), "utf8");
  const matrixBrowsers = [
    ...ci.matchAll(/^\s*-\s+browser:\s+(chromium|firefox|webkit)\b/gmu),
  ].map((m) => m[1]);
  expect(engines.filter((e) => !matrixBrowsers.includes(e))).toEqual([]);

  expect(ci).toMatch(/playwright install \$\{\{\s*matrix\.browser\s*\}\}/u);
  expect(ci).toMatch(
    /playwright test -c playwright\.studio\.config\.ts --project=\$\{\{\s*matrix\.browser\s*\}\}/u,
  );
  expect(ci).toMatch(
    /playwright test -c playwright\.site\.config\.ts --project=\$\{\{\s*matrix\.browser\s*\}\}/u,
  );

  // Each matrix leg runs on its own runner; distinct port triples keep the legs
  // safe if they ever share one machine. Count only the e2e matrix block.
  const start = ci.indexOf("\n  e2e:\n");
  expect(start).toBeGreaterThan(-1);
  const next = ci.slice(start + 1).search(/\n {2}\S/u);
  const block =
    next === -1 ? ci.slice(start) : ci.slice(start, start + 1 + next);
  const ports = [
    ...block.matchAll(/^\s*(?:port|auth_port|edge_port):\s+"(\d+)"/gmu),
  ].map((m) => m[1]);
  expect(ports.length).toBe(engines.length * 3);
  expect(new Set(ports).size).toBe(ports.length);
});
