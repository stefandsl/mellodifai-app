import { defineConfig } from "@playwright/test";
import site from "./playwright.site.config";

// Exercise the real email flow against the selected loopback lab build.
const port = Number(process.env.E2E_PORT);
const baseURL = `http://127.0.0.1:${port}`;
if (
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535 ||
  (process.env.SITE_BASE_URL && process.env.SITE_BASE_URL !== baseURL)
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
  use: { ...site.use, baseURL, trace: "off" },
});
