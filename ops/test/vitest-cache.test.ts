import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { realRunner } from "../lib/run.js";
import { testTempBase } from "./temp-base.js";

it("allocates separate Vitest caches and removes them when the runs exit", async () => {
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const readCache = async () => {
    const { stdout, code, stderr } = await realRunner(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        "import config from './vitest.config.ts'; console.log(config.cacheDir)",
      ],
      { cwd },
    );
    expect(code, stderr).toBe(0);
    return stdout.trim();
  };
  const dirs = await Promise.all([readCache(), readCache()]);
  expect(new Set(dirs).size).toBe(2);
  for (const dir of dirs) {
    expect(dirname(dir)).toBe(testTempBase());
    expect(existsSync(dir)).toBe(false);
  }
});
