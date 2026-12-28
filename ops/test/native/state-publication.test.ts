import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import { type StackState, writeState } from "../../lib/native/processes.js";
import { fixture } from "./fixtures.js";

const { publish } = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock("../../lib/native/windows-state.js", async (original) => {
  const { windowsStatePublisher } =
    await original<typeof import("../../lib/native/windows-state.js")>();
  return {
    windowsStatePublisher: () =>
      publish.mockImplementation(windowsStatePublisher()),
  };
});

it.skipIf(process.platform !== "win32")(
  "publishes atomic state while a reader holds the original snapshot open",
  async () => {
    const dir = fixture();
    const file = join(dir, "state.json");
    writeFileSync(file, "{}");
    const reader = openSync(file, "r");
    const stop = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(
      `const { parentPort, workerData: { file, stop } } = require("node:worker_threads");
       const { readFileSync } = require("node:fs");
       let reads = 0;
       do {
         JSON.parse(readFileSync(file, "utf8"));
         if (++reads === 1) parentPort.postMessage("reading");
       } while (!Atomics.load(stop, 0));`,
      { eval: true, workerData: { file, stop } },
    );
    try {
      await once(worker, "message");
      const state: StackState = {
        supervisor: { pid: process.pid, startedAt: "test" },
        phase: "ready",
        updatedAt: "test",
        services: {},
      };
      for (let i = 0; i < 200; i++) {
        state.updatedAt = String(i);
        writeState(file, state);
      }
      const exited = once(worker, "exit");
      Atomics.store(stop, 0, 1);
      expect(await exited).toEqual([0]);
      expect(readFileSync(reader, "utf8")).toBe("{}");
      expect(JSON.parse(readFileSync(file, "utf8")).updatedAt).toBe("199");
    } finally {
      closeSync(reader);
      await worker.terminate();
    }
  },
  30_000,
);

it.skipIf(process.platform !== "win32")(
  "immediately reports a persistent sharing denial and keeps the previous complete state",
  async () => {
    const dir = fixture();
    const file = join(dir, "state.json");
    writeFileSync(file, JSON.stringify({ previous: true }));
    const holder = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$f=[IO.File]::Open($env:MDF_TEST_STATE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite); try { [Console]::WriteLine('ready'); [Console]::ReadLine() | Out-Null } finally { $f.Dispose() }",
      ],
      {
        env: { ...process.env, MDF_TEST_STATE: file },
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const waits = vi.spyOn(Atomics, "wait");
    const exited = new Promise<void>((done) =>
      holder.once("exit", () => done()),
    );
    try {
      await new Promise<void>((done, fail) => {
        holder.stdout.once("data", () => done());
        holder.once("error", fail);
      });
      publish.mockClear();
      const start = Date.now();
      expect(() =>
        writeState(file, {
          supervisor: { pid: 1, startedAt: "test" },
          phase: "ready",
          updatedAt: "test",
          services: {},
        }),
      ).toThrow(/Replace state publication failed \(Win32 (5|32)\)/);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(waits).toHaveBeenCalledTimes(0);
      expect(Date.now() - start).toBeLessThan(5000);
      expect(readdirSync(dir)).toEqual(["state.json"]);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
        previous: true,
      });
    } finally {
      waits.mockRestore();
      holder.stdin.end("\n");
      await exited;
    }
  },
  15_000,
);
