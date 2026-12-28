import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { INSPECTOR_TIMEOUT_MS, runInspector } from "./run-inspector.mjs";

vi.mock("node:child_process", async (original) => {
  const actual = await original();
  return { ...actual, execFileSync: vi.fn(actual.execFileSync) };
});

it("leaves time for Python to drain the job and report its deadline", () => {
  execFileSync.mockImplementationOnce((_command, args, options) => {
    const run = Number(args[2]);
    const cleanup = Number(args[3]);
    expect(run).toBeGreaterThan(0);
    expect(cleanup).toBeGreaterThan(0);
    expect(run + cleanup).toBeLessThan(options.timeout);
    expect(options.timeout).toBe(INSPECTOR_TIMEOUT_MS);
    expect(options.timeout).toBeGreaterThan(0);
    throw Object.assign(new Error(), { code: "ETIMEDOUT" });
  });
  expect(() => runInspector("pass")).toThrow(/Windows inspector exceeded/);
});

it.runIf(process.platform === "win32")("checks the Windows job guards", () => {
  const tests = fileURLToPath(
    new URL("./inspector-guards.py", import.meta.url),
  );
  execFileSync("python", ["-B", tests], { timeout: INSPECTOR_TIMEOUT_MS });
});
