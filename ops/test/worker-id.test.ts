import { hostname } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { resolveWorkerId } from "../lib/worker-id.js";

afterEach(() => vi.unstubAllEnvs());

it("uses the host name when COMPUTERNAME is absent", () => {
  vi.stubEnv("COMPUTERNAME", undefined);
  expect(resolveWorkerId(undefined)).toBe(`worker-${hostname()}`);
});

it("preserves configured and existing host-based worker IDs", () => {
  vi.stubEnv("COMPUTERNAME", "PC1");
  expect(resolveWorkerId(undefined)).toBe("worker-PC1");
  expect(resolveWorkerId("operator-id")).toBe("operator-id");
});

it("trims configured IDs and computer names and skips blank values", () => {
  vi.stubEnv("COMPUTERNAME", "  PC1  ");
  expect(resolveWorkerId("  operator  ")).toBe("operator");
  expect(resolveWorkerId("  ")).toBe("worker-PC1");
  vi.stubEnv("COMPUTERNAME", "   ");
  expect(resolveWorkerId("")).toBe(`worker-${hostname()}`);
});
