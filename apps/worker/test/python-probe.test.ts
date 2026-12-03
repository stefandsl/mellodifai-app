import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import {
  preflightPaidJob,
  probePython,
  withJobTools,
} from "../src/job-tools.js";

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

it("checks an installed remake stems environment before paid analysis", async () => {
  const root = await mkdtemp(join(tmpdir(), "remake-probe-"));
  try {
    vi.stubEnv("REMAKE_ENGINE_ROOT", root);
    vi.stubEnv("MDF_FFPROBE", process.execPath);
    vi.stubEnv("MDF_FFMPEG", process.execPath);
    vi.stubEnv("REMAKE_PYTHON", process.execPath);
    vi.stubEnv("REMAKE_STEMS_PYTHON", process.execPath);
    vi.stubEnv("REMAKE_LABSE_PYTHON", process.execPath);
    await mkdir(join(root, "tools"));
    await writeFile(join(root, "tools", "analyze_audio.py"), "");
    execute.mockImplementation(async (_cmd, args: string[]) => ({
      stdout: args.includes("demucs") ? "demucs" : "",
    }));
    await expect(
      withJobTools("remake_analyse", {}, preflightPaidJob),
    ).rejects.toThrow("Missing required Python environment: demucs");
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
