import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { probePython } from "../src/job-tools.js";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  execFile: Object.assign(vi.fn(), { [promisify.custom]: execute }),
}));

it("shares an asynchronous bounded Python check and retries failed probes", async () => {
  let finish: ((value: { stdout: string }) => void) | undefined;
  execute.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = probePython(process.execPath, ["torch"]);
  const second = probePython(process.execPath, ["torch"]);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]?.[2].timeout).toBeGreaterThan(0);
  expect(execute.mock.calls[0]?.[2].timeout).toBeLessThanOrEqual(5000);
  finish?.({ stdout: "torch" });
  await Promise.all([
    expect(first).rejects.toThrow("torch"),
    expect(second).rejects.toThrow("torch"),
  ]);
  execute.mockResolvedValue({ stdout: "" });
  await probePython(process.execPath, ["torch"]);
  await probePython(process.execPath, ["torch"]);
  expect(execute).toHaveBeenCalledTimes(2);
});
