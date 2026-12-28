import { EventEmitter } from "node:events";
import { constants } from "node:os";
import { expect, it, vi } from "vitest";
import { serveBuiltE2EWorkspace } from "../e2e-server.js";

vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: (_node: string, args: string[]) => {
    const child = new EventEmitter();
    queueMicrotask(() =>
      args.includes("start")
        ? child.emit("close", null, "SIGKILL")
        : child.emit("close", 0, null),
    );
    return child;
  },
}));

it("reports the signal and its shell status on unexpected server termination", async () => {
  await expect(
    serveBuiltE2EWorkspace(".", "stub", 3234, {}),
  ).rejects.toMatchObject({
    exitCode: 128 + constants.signals.SIGKILL,
    message: "E2E Next start failed (SIGKILL)",
  });
});
