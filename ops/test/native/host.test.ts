import { expect, it, vi } from "vitest";
import { processIdentities } from "../../lib/native/host.js";
import type { Runner } from "../../lib/run.js";

it("returns an empty identity map for a clean ps no-match", async () => {
  const runner = vi
    .fn<Runner>()
    .mockResolvedValue({ code: 1, stdout: "", stderr: "" });
  expect(await processIdentities([2147483647], runner, "linux")).toEqual(
    new Map(),
  );
});

it.each([
  { code: 1, stdout: "", stderr: "permission denied" },
  { code: 2, stdout: "", stderr: "" },
  { code: 1, stdout: "123 start-time", stderr: "" },
])(
  "rejects ps failure $code with stdout '$stdout' and stderr '$stderr'",
  async (result) => {
    const runner = vi.fn<Runner>().mockResolvedValue(result);
    await expect(
      processIdentities([2147483647], runner, "linux"),
    ).rejects.toThrow("Cannot read the host process table");
  },
);

it("rejects a silent ps failure for a pid that still exists", async () => {
  const runner = vi
    .fn<Runner>()
    .mockResolvedValue({ code: 1, stdout: "", stderr: "" });
  await expect(
    processIdentities([process.pid], runner, "linux"),
  ).rejects.toThrow("Cannot read the host process table");
});
