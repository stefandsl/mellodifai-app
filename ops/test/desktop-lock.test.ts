import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { oneAtATime, StartBusy } from "../lib/desktop-lock.js";

function signal() {
  let notify!: () => void;
  const promise = new Promise<void>((done) => {
    notify = done;
  });
  return { notify, promise };
}

it.skipIf(process.platform !== "win32")(
  "runs two starts of the same install one after the other and tells the second it waits",
  async () => {
    const root = mkdtempSync(
      join(process.env.TEMP ?? "E:/mellodifai/tmp", "mdf-start-lock-"),
    );
    const lock = join(root, "start.lease");
    const events: string[] = [];
    const logonEntered = signal();
    const waiting = signal();
    const start = (name: string, hold: () => Promise<void>) =>
      oneAtATime(
        lock,
        async () => {
          events.push(`${name} in`);
          await hold();
          events.push(`${name} out`);
        },
        {
          onWait: () => {
            events.push(`${name} waits`);
            waiting.notify();
          },
        },
      );
    try {
      await Promise.all([
        start("logon", () => {
          logonEntered.notify();
          return waiting.promise;
        }),
        logonEntered.promise.then(() => start("icon", async () => {})),
      ]);
      // The icon click came second: it said it waits, then ran after the logon start left.
      expect(events).toEqual([
        "logon in",
        "icon waits",
        "logon out",
        "icon in",
        "icon out",
      ]);
      // A start that failed releases the lock for the next one.
      await expect(
        oneAtATime(lock, async () => {
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      expect(await oneAtATime(lock, async () => "next")).toBe("next");
      // Still held at the deadline: a StartBusy, never a generic error.
      // The holder takes the lock through a PowerShell helper too, so wait until it is
      // inside, and keep it there until the late start was refused.
      const inside = signal();
      const released = signal();
      const holder = oneAtATime(lock, async () => {
        inside.notify();
        await released.promise;
      });
      await inside.promise;
      try {
        await expect(
          oneAtATime(lock, async () => "late", { timeoutMs: 500 }),
        ).rejects.toBeInstanceOf(StartBusy);
      } finally {
        released.notify();
        await holder;
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  60_000,
);
