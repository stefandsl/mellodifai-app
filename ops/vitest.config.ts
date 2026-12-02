import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import { testTempBase } from "./test/temp-base.js";

const cacheDir = mkdtempSync(join(testTempBase(), "ops-vitest-"));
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
