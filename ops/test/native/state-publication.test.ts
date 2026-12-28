import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { expect, it, vi } from "vitest";
import {
  type StackState,
  Supervisor,
  writeState,
} from "../../lib/native/processes.js";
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

it.each([50, 87, 5, 32])(
  "selects the rename operation for Win32 %i",
  async (code) => {
    const { windowsStatePublisher } = await vi.importActual<
      typeof import("../../lib/native/windows-state.js")
    >("../../lib/native/windows-state.js");
    const rename = vi.fn(
      (_source: string, _destination: string, posix: boolean) =>
        posix ? code : 0,
    );
    const replace = () => windowsStatePublisher(rename)("temp", "state");
    if (code === 50 || code === 87) {
      replace();
      expect(rename.mock.calls).toEqual([
        ["temp", "state", true],
        ["temp", "state", false],
      ]);
    } else {
      expect(replace).toThrow(`Win32 ${code}`);
      expect(rename.mock.calls).toEqual([["temp", "state", true]]);
    }
  },
);

const stages = ["start", "recover", "stop", "final", "pending"] as const;
it
  .runIf(process.platform === "win32")
  .each(
    stages.flatMap((stage) =>
      ["destination", "temp"].map((target) => ({ stage, target })),
    ),
  )(
  "supervises children through $stage with a locked $target",
  async ({ stage, target }) => {
    const koffi: typeof import("koffi") = createRequire(import.meta.url)(
      "koffi",
    );
    const kernel = koffi.load("kernel32.dll");
    const open = kernel.func(
      "intptr_t __stdcall CreateFileW(str16, uint32_t, uint32_t, void *, uint32_t, uint32_t, void *)",
    );
    const close = kernel.func("int __stdcall CloseHandle(intptr_t)");
    const handles: Array<number | bigint> = [];
    function hold(path: string) {
      const h = open(
        path,
        0x80000000,
        3 /* share read/write only */,
        null,
        3,
        0,
        null,
      );
      expect(Number(h)).not.toBe(-1);
      handles.push(h);
    }
    const run = join(fixture(), "run");
    mkdirSync(run);
    const file = join(run, "state.json");
    const unrelated = "state.json.backup.tmp";
    writeFileSync(join(run, unrelated), "keep");
    const original = publish.getMockImplementation()!;
    const children: ReturnType<typeof spawn>[] = [];
    const exits: Promise<unknown>[] = [];
    const events = new EventEmitter();
    const messages: string[] = [];
    const supervisor = new Supervisor(
      [
        {
          kind: "service",
          id: "fixture",
          dependsOn: [],
          ready: async () => true,
          async start() {
            const child = spawn(
              process.execPath,
              ["-e", "process.stdin.resume()"],
              {
                windowsHide: true,
                stdio: ["pipe", "ignore", "ignore"],
              },
            );
            children.push(child);
            const exited = once(child, "exit").then(() => {});
            exits.push(exited);
            return {
              pid: child.pid!,
              exited,
              async stop() {
                child.kill();
                await exited;
              },
            };
          },
        },
      ],
      { pid: process.pid, startedAt: "test" },
      {
        statePath: file,
        identify: async (pid) => ({ pid, startedAt: "test" }),
        policy: { maxRestarts: 1, windowMs: 10000, backoffMs: 0 },
        log(message) {
          messages.push(message);
          if (message === "fixture: ready" && children.length === 2)
            events.emit("recovered");
        },
      },
    );
    const unlock = () => {
      publish.mockImplementation(original);
      for (const handle of handles.splice(0)) close(handle);
    };
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      if (stage !== "start" && stage !== "pending") await supervisor.start();
      const previous = readFileSync(file, "utf8");
      if (target === "destination" && stage !== "final") hold(file);
      const liveAtPublication: boolean[] = [];
      publish.mockImplementation((temp: string, destination: string) => {
        liveAtPublication.push(
          children.some((c) => c.exitCode === null && c.signalCode === null),
        );
        if (stage !== "final" || !liveAtPublication.at(-1)) {
          if (target === "temp") hold(temp);
          else if (stage === "final") hold(file);
        }
        return original(temp, destination);
      });
      if (stage === "start" || stage === "pending") await supervisor.start();
      if (stage === "recover") {
        const recovered = once(events, "recovered");
        children[0]!.kill();
        await recovered;
      }
      if (stage === "final") {
        await supervisor.stop();
        expect(JSON.parse(readFileSync(file, "utf8")).phase).toBe("stopping");
        expect(liveAtPublication).toEqual([true, false]);
      } else if (stage === "pending") {
        expect(vi.getTimerCount()).toBe(1);
        await supervisor.stop();
        expect(vi.getTimerCount()).toBe(0);
      } else if (stage === "stop") {
        await supervisor.stop();
        expect(liveAtPublication).toEqual([true, false]);
      } else {
        expect(supervisor.snapshot().services.fixture?.status).toBe("ready");
        const child = children.at(-1)!;
        expect([child.exitCode, child.signalCode]).toEqual([null, null]);
      }
      expect(
        messages.some((m) =>
          /State publication failed: .*Win32 (5|32)/.test(m),
        ),
      ).toBe(true);
      if (stage !== "final") expect(readFileSync(file, "utf8")).toBe(previous);
      if (stage === "start" || stage === "recover") {
        const snapshot = supervisor.snapshot();
        const attempts = liveAtPublication.length;
        vi.advanceTimersByTime(750);
        expect(liveAtPublication.length - attempts).toBe(3);
        expect(
          messages.filter((m) => m.startsWith("State publication failed:")),
        ).toHaveLength(1);
        expect(readFileSync(file, "utf8")).toBe(previous);
        if (target === "temp")
          expect(readdirSync(run).length).toBeGreaterThan(2);
        unlock();
        for (const entry of readdirSync(run)) {
          if (entry !== unrelated && entry.endsWith(".tmp"))
            utimesSync(join(run, entry), 1, 1);
        }
        vi.advanceTimersByTime(250);
        expect(messages.filter((m) => m === "State published")).toEqual([
          "State published",
        ]);
        const published = JSON.parse(readFileSync(file, "utf8"));
        expect(published).toEqual(snapshot);
        expect(published.phase).toBe("ready");
        expect(published.services.fixture.pid).toBe(children.at(-1)!.pid);
        if (stage === "recover")
          expect(published.services.fixture.pid).not.toBe(
            JSON.parse(previous).services.fixture.pid,
          );
        expect(readdirSync(run).sort()).toEqual(["state.json", unrelated]);
      }
      expect(vi.getTimerCount()).toBe(0);
      unlock();
      await supervisor.stop();
      expect(JSON.parse(readFileSync(file, "utf8")).phase).toBe("stopped");
      expect(
        children.every((c) => c.exitCode !== null || c.signalCode !== null),
      ).toBe(true);
    } finally {
      unlock();
      await supervisor.stop();
      for (const child of children) child.kill();
      vi.useRealTimers();
      await Promise.all(exits);
    }
  },
);

it("sweeps only old state staging files", () => {
  const run = join(fixture(), "run");
  mkdirSync(run);
  const old = "state.json.00000000-0000-4000-8000-000000000001.tmp";
  const fresh = "state.json.00000000-0000-4000-8000-000000000002.tmp";
  writeFileSync(join(run, old), "orphan");
  utimesSync(join(run, old), 1, 1);
  writeFileSync(join(run, fresh), "in progress");
  writeState(join(run, "state.json"), {
    supervisor: { pid: 1, startedAt: "test" },
    phase: "starting",
    updatedAt: "test",
    services: {},
  });
  expect(readdirSync(run).sort()).toEqual(["state.json", fresh]);
  expect(readFileSync(join(run, fresh), "utf8")).toBe("in progress");
});
