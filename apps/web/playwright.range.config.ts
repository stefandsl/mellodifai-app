import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  globalSetup: undefined,
  testMatch: "range-editor.spec.ts",
  use: { ...base.use, screenshot: "only-on-failure" },
  webServer: Array.isArray(base.webServer)
    ? base.webServer.map((server, index) =>
        index === 2 && process.env.RANGE_PRODUCTION_BUILD === "1"
          ? {
              ...server,
              command: `pnpm exec next start -H 127.0.0.1 -p ${process.env.E2E_PORT}`,
            }
          : server,
      )
    : base.webServer,
  projects: (["chromium", "firefox", "webkit"] as const).map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
});
