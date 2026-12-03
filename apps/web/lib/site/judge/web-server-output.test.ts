// @vitest-environment node
import { expect, it, vi } from "vitest";

it("pipes startup output from every studio and site server in CI", async () => {
  vi.stubEnv("CI", "true");
  vi.stubEnv("WORKER_FAKE", "1");
  vi.stubEnv("E2E_PORT", "3294");
  vi.stubEnv("E2E_AUTH_PORT", "3295");
  vi.stubEnv("E2E_EDGE_PORT", "3296");
  vi.stubEnv("SITE_BASE_URL", undefined);
  vi.stubEnv("SITE_PRODUCTION_BUILD", "1");
  vi.stubEnv("SITE_ROLLBACK_PORT", "3297");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:55335");
  vi.stubEnv("TEST_DB_URL", "postgres://127.0.0.1:55336/test");
  vi.stubEnv("MDF_WEB_DATABASE_URL", process.env.TEST_DB_URL);
  vi.stubEnv("MDF_AUTH_DATABASE_URL", process.env.TEST_DB_URL);
  try {
    const { default: studio } = await import(
      "../../../playwright.studio.config"
    );
    const { default: site } = await import("../../../playwright.site.config");
    const servers = [studio.webServer, site.webServer].flat();
    expect(servers).toHaveLength(5);
    for (const server of servers) {
      expect([server?.stdout, server?.stderr]).toEqual(["pipe", "pipe"]);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
