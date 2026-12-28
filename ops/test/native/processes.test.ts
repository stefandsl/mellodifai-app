import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import * as host from "../../lib/native/host.js";
import { nativeLayout } from "../../lib/native/layout.js";
import { acquireLease, withStackLease } from "../../lib/native/lease.js";
import { verifiedPostmaster } from "../../lib/native/postgres.js";
import * as processes from "../../lib/native/processes.js";
import { type StackState, Supervisor } from "../../lib/native/processes.js";
import {
  assertPortsFree,
  nativeStatus,
  runNativeCommand,
  stopOrphans,
} from "../../lib/native/stack.js";
import type { Runner } from "../../lib/run.js";
import { fixture } from "./fixtures.js";

vi.mock("../../lib/native/host.js", async (importOriginal) => ({
  ...(await importOriginal<typeof host>()),
  processIdentities: vi.fn(
    async (pids: number[]) =>
      new Map(pids.map((pid) => [pid, { pid, startedAt: "now" }])),
  ),
  sameProcess: vi.fn(async () => false),
  terminateTree: vi.fn(async () => {}),
  portOpen: vi.fn(async () => false),
}));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
const self = { pid: 123, startedAt: "now" };
it("refuses a PostgreSQL pid file with a foreign creation time or data directory", async () => {
  vi.stubEnv("MELLODIFAI_ROOT", fixture());
  const layout = nativeLayout("e2e");
  mkdirSync(layout.pgdata, { recursive: true });
  const file = join(layout.pgdata, "postmaster.pid");
  const epoch = Math.floor(Date.now() / 1000);
  vi.mocked(host.processIdentities).mockResolvedValueOnce(
    new Map([
      [
        42,
        { pid: 42, startedAt: new Date((epoch - 100) * 1000).toISOString() },
      ],
    ]),
  );
  writeFileSync(file, `42\n${layout.pgdata}\n${epoch}\n`);
  expect(await verifiedPostmaster(layout)).toBeNull();
  writeFileSync(file, `42\n${join(layout.root, "foreign")}\n${epoch}\n`);
  expect(await verifiedPostmaster(layout)).toBeNull();
  vi.mocked(host.processIdentities).mockResolvedValueOnce(
    new Map([
      [42, { pid: 42, startedAt: new Date(epoch * 1000).toISOString() }],
    ]),
  );
  writeFileSync(file, `42\n${layout.pgdata}\n${epoch}\n`);
  expect(await verifiedPostmaster(layout)).toEqual({
    pid: 42,
    startedAt: new Date(epoch * 1000).toISOString(),
  });
});
it("never signals a foreign process referenced by a stale pid record", async () => {
  const actual = await vi.importActual<typeof host>("../../lib/native/host.js");
  const runner = vi.fn<Runner>().mockResolvedValue({
    code: 0,
    stdout: "123 new-creation-time\n",
    stderr: "",
  });
  await actual.terminateTree(
    { pid: 123, startedAt: "old-creation-time" },
    runner,
    "win32",
  );
  expect(runner).toHaveBeenCalledOnce();
  expect(runner.mock.calls[0]?.[0]).toBe("powershell.exe");
});
it("takes over a stale lock but refuses a live holder", async () => {
  const path = join(fixture(), "stack.lock");
  writeFileSync(path, JSON.stringify({ pid: 98765, startedAt: "old" }));
  const release = await acquireLease(path, "start");
  expect(JSON.parse(readFileSync(`${path}.holder.json`, "utf8"))).toEqual({
    pid: process.pid,
    command: "start",
  });
  try {
    await expect(acquireLease(path, "stop", 50)).rejects.toThrow(
      "Stack lease held by start",
    );
  } finally {
    await release();
  }
});
it("refuses an occupied lab port with a clear message without opening sockets", async () => {
  vi.stubEnv("MELLODIFAI_ROOT", fixture());
  vi.mocked(host.portOpen).mockResolvedValueOnce(true);
  const runner = vi
    .fn<Runner>()
    .mockResolvedValue({ code: 0, stdout: "----- -----\n", stderr: "" });
  await expect(
    assertPortsFree("e2e", nativeLayout("e2e"), runner),
  ).rejects.toThrow("port 45621 is already in use on 127.0.0.1");
});
it("does not trust a state file pointing at a reused pid", async () => {
  vi.stubEnv("MELLODIFAI_ROOT", fixture());
  const layout = nativeLayout("e2e");
  const state: StackState = {
    supervisor: self,
    phase: "ready",
    updatedAt: "now",
    services: {
      gateway: { status: "ready", pid: 321, startedAt: "old", restarts: 0 },
    },
  };
  const { mkdirSync } = await import("node:fs");
  mkdirSync(layout.run, { recursive: true });
  writeFileSync(join(layout.run, "state.json"), JSON.stringify(state));
  expect(
    (await nativeStatus("e2e")).services.find((s) => s.id === "gateway")?.pid,
  ).toBeNull();
});
it("finishes the stop wait when the supervisor pid is reused", async () => {
  vi.stubEnv("MELLODIFAI_ROOT", fixture());
  const layout = nativeLayout("e2e");
  const supervisor = { pid: process.pid, startedAt: "original" };
  processes.writeState(join(layout.run, "state.json"), {
    supervisor,
    phase: "ready",
    updatedAt: "now",
    services: {},
  });
  // Alive at admission and at the first poll, replaced before the second.
  vi.mocked(host.sameProcess)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(true);
  const wait = vi
    .spyOn(processes, "waitFor")
    .mockImplementation(async (gone) => {
      expect(await gone()).toBe(false);
      expect(await gone()).toBe(true);
      return true;
    });
  try {
    await runNativeCommand("stop", "e2e", {}, { writeEnvFile: vi.fn() });
    expect(wait).toHaveBeenCalledOnce();
    expect(host.sameProcess).toHaveBeenNthCalledWith(3, supervisor);
    expect(host.terminateTree).not.toHaveBeenCalled();
  } finally {
    wait.mockRestore();
  }
});
it("keeps polling after an identity query fails and terminates on timeout", async () => {
  vi.stubEnv("MELLODIFAI_ROOT", fixture());
  const supervisor = { pid: process.pid, startedAt: "original" };
  processes.writeState(join(nativeLayout("e2e").run, "state.json"), {
    supervisor,
    phase: "ready",
    updatedAt: "now",
    services: {},
  });
  const identity = vi
    .mocked(host.sameProcess)
    .mockResolvedValue(true)
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(new Error("identity query failed"));
  const waitFor = processes.waitFor;
  const wait = vi
    .spyOn(processes, "waitFor")
    .mockImplementation(async (check, timeout, interval = 250) => {
      vi.useFakeTimers();
      try {
        const result = waitFor(check, timeout, interval);
        await vi.advanceTimersByTimeAsync(interval);
        expect(identity).toHaveBeenNthCalledWith(3, supervisor);
        expect(host.terminateTree).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(timeout - interval);
        return await result;
      } finally {
        vi.useRealTimers();
      }
    });
  try {
    await runNativeCommand("stop", "e2e", {}, { writeEnvFile: vi.fn() });
    expect(vi.mocked(host.terminateTree).mock.calls).toEqual([[supervisor]]);
  } finally {
    wait.mockRestore();
    identity.mockResolvedValue(false);
  }
});
it("finishes the stop wait without querying a dead supervisor's identity", async () => {
  vi.stubEnv("MELLODIFAI_ROOT", fixture());
  processes.writeState(join(nativeLayout("e2e").run, "state.json"), {
    supervisor: self,
    phase: "ready",
    updatedAt: "now",
    services: {},
  });
  vi.mocked(host.sameProcess).mockResolvedValueOnce(true);
  const alive = vi.spyOn(host, "pidAlive").mockReturnValue(false);
  try {
    await runNativeCommand("stop", "e2e", {}, { writeEnvFile: vi.fn() });
    expect(host.sameProcess).toHaveBeenCalledTimes(1);
    expect(alive).toHaveBeenCalledWith(self.pid);
    expect(host.terminateTree).not.toHaveBeenCalled();
  } finally {
    alive.mockRestore();
  }
});
it("stops orphan records in reverse order with creation-time identities", async () => {
  vi.stubEnv("MELLODIFAI_ROOT", fixture());
  const layout = nativeLayout("e2e");
  const state: StackState = {
    supervisor: self,
    phase: "ready",
    updatedAt: "now",
    services: {
      auth: { status: "ready", pid: 10, startedAt: "auth-time", restarts: 0 },
      gateway: {
        status: "ready",
        pid: 20,
        startedAt: "gateway-time",
        restarts: 0,
      },
    },
  };
  await expect(stopOrphans(layout, state)).rejects.toThrow(
    "requires the exclusive stack lease",
  );
  await withStackLease("e2e", "stop", () => stopOrphans(layout, state));
  expect(vi.mocked(host.terminateTree).mock.calls).toEqual([
    [{ pid: 20, startedAt: "gateway-time" }],
    [{ pid: 10, startedAt: "auth-time" }],
  ]);
});
it("bounds repeated deaths and does not restart after the budget is exhausted", async () => {
  const deaths: (() => void)[] = [];
  const start = vi.fn(async () => ({
    pid: 100 + deaths.length,
    exited: new Promise<void>((resolve) => deaths.push(resolve)),
    stop: async () => {},
  }));
  const supervisor = new Supervisor(
    [
      {
        kind: "service",
        id: "flaky",
        dependsOn: [],
        start,
        ready: async () => true,
      },
    ],
    self,
    {
      statePath: join(fixture(), "state.json"),
      identify: async (pid) => ({ pid, startedAt: "now" }),
      policy: { maxRestarts: 2, windowMs: 60_000, backoffMs: 1 },
    },
  );
  vi.useFakeTimers();
  try {
    await supervisor.start();
    for (let index = 0; index < 3; index++) {
      deaths[index]?.();
      await vi.advanceTimersByTimeAsync(2);
      if (index < 2) expect(start).toHaveBeenCalledTimes(index + 2);
      else expect(supervisor.snapshot().services.flaky?.status).toBe("failed");
    }
    expect(start).toHaveBeenCalledTimes(3);
    expect(supervisor.snapshot().services.flaky?.restarts).toBe(2);
  } finally {
    vi.useRealTimers();
  }
  await supervisor.stop();
});
