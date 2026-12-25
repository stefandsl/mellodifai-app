// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("keeps the Windows launcher landing page out of other deployments", async () => {
  vi.stubEnv("MDF_DESKTOP", "0");
  expect((await GET()).status).toBe(404);
});

it("finishes login with a fixed same-origin navigation, without redirecting the cross-site request", async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  const res = await GET();
  expect(res.status).toBe(200);
  expect(res.headers.has("location")).toBe(false);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("content-security-policy")).toContain(
    "frame-ancestors 'none'",
  );
  const html = await res.text();
  expect(html).toContain('http-equiv="refresh" content="0;url=/studio"');
  expect(html).toContain('href="/studio"');
  expect(html).not.toMatch(/<script|token_hash|https?:|[?&]next=/iu);
});
