import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { AUTH_ORIGINS } from "../../ops/lib/auth-origins";
import { assertTestWebStack } from "../../ops/test-db-guard";
import { localSupabaseUrl } from "./e2e/local-env";

// The public site on three browser engines. The site needs no sign-in, so only the web server
// runs (on E2E_PORT, the same guarded test stack as e2e/, never the owner's server on 3000).
const supabaseUrl = localSupabaseUrl();
const stack = new URL(supabaseUrl).port === "45621" ? "e2e" : "ci";
const port = Number(process.env.E2E_PORT ?? 3210);
const productionBuild =
  process.env.SITE_PRODUCTION_BUILD === "1" ||
  process.env.E2E_PRODUCTION_BUILD === "1";
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("Invalid E2E server port");
if (
  productionBuild &&
  (!process.env.E2E_PORT ||
    port === 3000 ||
    (port >= 3210 && port <= 3212) ||
    (port >= 44320 && port <= 44329) ||
    (port >= 45620 && port <= 45629))
)
  throw new Error(
    "Set E2E_PORT to an available port outside the reserved stacks",
  );
if (process.env.WORKER_FAKE !== "1")
  throw new Error("E2E requires WORKER_FAKE=1");
assertTestWebStack(process.env);
const runtime =
  process.env.RUNNER_TEMP || process.env.MELLODIFAI_ROOT || "E:/mellodifai";

export default defineConfig({
  testDir: "./e2e/site",
  outputDir: join(runtime, "test-results/web-site"),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 2,
  // SITE_BASE_URL: judge a server that already runs (a lab build), without starting one.
  use: {
    baseURL: process.env.SITE_BASE_URL ?? `http://127.0.0.1:${port}`,
    trace: "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: process.env.SITE_BASE_URL
    ? undefined
    : {
        command: productionBuild
          ? `pnpm exec next start -H 127.0.0.1 -p ${port}`
          : `pnpm --workspace-root ops e2e-server.ts ${port}`,
        url: `http://127.0.0.1:${port}/`,
        timeout: 240_000,
        reuseExistingServer: false,
        env: {
          ...process.env,
          TEMP: runtime,
          TMP: runtime,
          TMPDIR: runtime,
          NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "",
          SUPABASE_INTERNAL_URL: supabaseUrl,
          MDF_WEB_DATABASE_URL: process.env.MDF_WEB_DATABASE_URL ?? "",
          // Discovery and bearer challenges use the stack's registered origin.
          SITE_URL: AUTH_ORIGINS[stack].siteUrl,
        },
      },
});
