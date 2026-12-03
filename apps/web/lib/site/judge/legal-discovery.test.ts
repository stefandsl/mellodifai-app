// @vitest-environment node
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

// Exercise the same ESM loader as CI. Listing tests never starts a server.
it("discovers both legal pages on every site engine", () => {
  const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const output = execFileSync(
    process.execPath,
    [cli, "test", "-c", "playwright.site.config.ts", "legal.spec.ts", "--list"],
    {
      cwd: join(import.meta.dirname, "../../.."),
      encoding: "utf8",
      timeout: 30_000,
      env: {
        ...process.env,
        WORKER_FAKE: "1",
        E2E_PORT: "3297",
        SUPABASE_URL: "http://127.0.0.1:45621",
        TEST_DB_URL: "postgres://127.0.0.1:45622/postgres",
        MDF_WEB_DATABASE_URL: "postgres://127.0.0.1:45622/postgres",
      },
    },
  );
  for (const engine of ["chromium", "firefox", "webkit"]) {
    for (const slug of ["privacy", "terms"]) {
      expect(output).toMatch(
        new RegExp(`\\[${engine}\\].*${slug} without JavaScript`, "u"),
      );
    }
  }
}, 35_000);

it("starts the built site on the selected lab port", async () => {
  vi.stubEnv("SITE_PRODUCTION_BUILD", "1");
  vi.stubEnv("SITE_BASE_URL", undefined);
  vi.stubEnv("WORKER_FAKE", "1");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:45621");
  vi.stubEnv("TEST_DB_URL", "postgres://127.0.0.1:45622/postgres");
  vi.stubEnv("MDF_WEB_DATABASE_URL", "postgres://127.0.0.1:45622/postgres");
  vi.stubEnv("E2E_PORT", "3297");
  try {
    const { default: config } = await import("../../../playwright.site.config");
    const server = Array.isArray(config.webServer)
      ? config.webServer[0]
      : config.webServer;
    expect(server?.command).toBe("pnpm exec next start -H 127.0.0.1 -p 3297");
    expect(server?.url).toBe("http://127.0.0.1:3297/");
    expect(server?.reuseExistingServer).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});
