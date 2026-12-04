import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import { testTempBase } from "./test/temp-base.js";

const base = testTempBase();
const marker = ".mellodifai-ops-vitest-owner";
for (const entry of readdirSync(base, { withFileTypes: true })) {
  if (!entry.isDirectory() || !/^ops-vitest-[A-Za-z0-9]{6}$/u.test(entry.name))
    continue;
  const dir = join(base, entry.name);
  try {
    const owner = JSON.parse(readFileSync(join(dir, marker), "utf8"));
    if (
      owner.dir !== dir ||
      owner.host !== hostname() ||
      !Number.isSafeInteger(owner.pid) ||
      owner.pid <= 0
    )
      continue;
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      // Only a confirmed absent process permits deletion. A reused PID is safe to retain.
      if ((error as NodeJS.ErrnoException).code === "ESRCH")
        rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // Includes unmarked folders, concurrent sweeps and incomplete marker writes.
  }
}
const cacheDir = mkdtempSync(join(base, "ops-vitest-"));
writeFileSync(
  join(cacheDir, marker),
  JSON.stringify({ dir: cacheDir, host: hostname(), pid: process.pid }),
  { flag: "wx" },
);
process.once("exit", () => rmSync(cacheDir, { recursive: true, force: true }));

export default defineConfig({
  cacheDir,
  test: {
    // Reuse a Windows process for multiple files, with a fresh VM per file.
    // Separate process handle tables keep concurrent native helpers isolated.
    pool: process.platform === "win32" ? "vmForks" : "forks",
    // Slowest-first starts the same group of Windows service hosts at once
    // in every concurrent suite. Shuffle files while preserving test order.
    sequence: {
      shuffle: { files: process.platform === "win32", tests: false },
    },
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "**/*.integration.test.ts"],
    // Many tests spawn PowerShell, PostgreSQL tools or file locks; on a busy PC (other agents
    // and labs on the same machine) those take more than the 5 s default, so a run fails at random.
    testTimeout: 30_000,
  },
});
