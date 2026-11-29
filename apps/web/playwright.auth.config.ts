import { defineConfig } from "@playwright/test";
import site from "./playwright.site.config";

// Exercise the real email flow on an already running, isolated native lab build.
const port = Number(process.env.E2E_PORT);
const baseURL = `http://127.0.0.1:${port}`;
if (
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535 ||
  process.env.SITE_BASE_URL !== baseURL
) {
  throw new Error(
    "Set SITE_BASE_URL to the loopback test server selected by E2E_PORT",
  );
}
export default defineConfig({
  ...site,
  testDir: "./e2e",
  testMatch: [/^.*[\\/]e2e[\\/]auth\.spec\.ts$/u, "**/sign-in-link.spec.ts"],
  workers: 1,
  globalSetup: "./e2e/auth-setup.ts",
  webServer: undefined,
  use: { ...site.use, baseURL, trace: "off" },
});
