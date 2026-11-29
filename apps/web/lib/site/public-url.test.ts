import { afterEach, expect, it, vi } from "vitest";
import { publicUrl } from "./public-url";

afterEach(() => vi.unstubAllEnvs());
it("requires an explicit production build origin for social images", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SITE_URL", undefined);
  expect(() => publicUrl("/image.png")).toThrow("SITE_URL");
  vi.stubEnv("SITE_URL", "https://lab.example");
  expect(publicUrl("/image.png")).toBe("https://lab.example/image.png");
});
