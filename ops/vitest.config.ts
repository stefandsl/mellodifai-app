import { join } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  cacheDir: join(
    process.env.RUNNER_TEMP ?? process.env.MELLODIFAI_ROOT ?? "E:/mellodifai",
    "cache/ops-vitest",
  ),
  test: {
    // On Windows, reuse worker threads with a fresh VM per file. Starting a Node
    // process per file competes with the native processes these tests exercise.
    pool: process.platform === "win32" ? "vmThreads" : "forks",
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
