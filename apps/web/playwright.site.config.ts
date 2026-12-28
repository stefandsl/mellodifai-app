import { join } from "node:path";
import {
  defineConfig,
  devices,
  type PlaywrightTestConfig,
} from "@playwright/test";
import { AUTH_ORIGINS } from "../../ops/lib/auth-origins";
import { stagedServerCommand } from "../../ops/lib/e2e-workspace";
import { assertTestWebStack } from "../../ops/test-db-guard";
import { localSupabaseUrl } from "./e2e/local-env";
import { maskedServerEnvironment } from "./e2e/server-env";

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
function reservedPort(value: number) {
  return (
    value === 3000 ||
    (value >= 3210 && value <= 3212) ||
    (value >= 44320 && value <= 44329) ||
    (value >= 45620 && value <= 45629)
  );
}
if (productionBuild && (!process.env.E2E_PORT || reservedPort(port)))
  throw new Error(
    "Set E2E_PORT to an available port outside the reserved stacks",
  );
if (process.env.WORKER_FAKE !== "1")
  throw new Error("E2E requires WORKER_FAKE=1");
assertTestWebStack(process.env);
// Exercise the release opt-in in both the webServer and the edge fixture.
process.env.MDF_PUBLIC_SITE ??= "1";
const runtime =
  process.env.RUNNER_TEMP || process.env.MELLODIFAI_ROOT || "E:/mellodifai";

// Set a second port to compare the same production build before and after opt-in.
const rollbackPort = Number(process.env.SITE_ROLLBACK_PORT);
if (
  process.env.SITE_ROLLBACK_PORT &&
  (!productionBuild ||
    process.env.SITE_BASE_URL ||
    !Number.isInteger(rollbackPort) ||
    rollbackPort < 1024 ||
    rollbackPort > 65535 ||
    rollbackPort === port ||
    reservedPort(rollbackPort))
)
  throw new Error("Invalid SITE_ROLLBACK_PORT");
const webServer = {
  command: productionBuild
    ? `pnpm exec next start -H 127.0.0.1 -p ${port}`
    : stagedServerCommand(runtime, port),
  url: `http://127.0.0.1:${port}/`,
  timeout: 240_000,
  stdout: process.env.CI === "true" ? "pipe" : "ignore",
  stderr: "pipe",
  reuseExistingServer: false,
  env: {
    ...maskedServerEnvironment("web"),
    TEMP: process.env.TEMP ?? runtime,
    TMP: process.env.TMP ?? runtime,
    TMPDIR: process.env.TMPDIR ?? runtime,
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "",
    SUPABASE_INTERNAL_URL: supabaseUrl,
    MDF_WEB_DATABASE_URL: process.env.MDF_WEB_DATABASE_URL ?? "",
    // Discovery and bearer challenges use the stack's registered origin.
    SITE_URL: AUTH_ORIGINS[stack].siteUrl,
  },
} satisfies NonNullable<Exclude<PlaywrightTestConfig["webServer"], unknown[]>>;
export default defineConfig({
  reporter:
    process.env.CI === "true"
      ? [["dot"], ["./e2e/first-navigation-reporter.ts"]]
      : undefined,
  testDir: "./e2e/site",
  outputDir: join(runtime, "test-results/web-site"),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 2,
  // SITE_BASE_URL: judge a server that already runs (a lab build), without starting one.
  use: {
    baseURL: process.env.SITE_BASE_URL ?? `http://127.0.0.1:${port}`,
    trace: process.env.CI
      ? {
          mode: "retain-on-failure",
          screenshots: false,
          snapshots: false,
          sources: false,
        }
      : "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: process.env.SITE_BASE_URL
    ? undefined
    : rollbackPort
      ? [
          webServer,
          {
            ...webServer,
            command: `pnpm exec next start -H 127.0.0.1 -p ${rollbackPort}`,
            url: `http://127.0.0.1:${rollbackPort}/`,
            env: { ...webServer.env, MDF_PUBLIC_SITE: "0" },
          },
        ]
      : webServer,
});
