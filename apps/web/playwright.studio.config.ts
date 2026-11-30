import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// e2e:studio gives each browser its own guarded servers and registration quota.
export default defineConfig({
  ...base,
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
});
