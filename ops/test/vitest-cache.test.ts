import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assert, expect, it } from "vitest";
import { realRunner } from "../lib/run.js";
import { fixture } from "./native/fixtures.js";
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

it("sweeps an interrupted run while preserving another live config and unrelated folders", () => {
  const base = fixture();
  const unrelated = join(base, "ops-vitest-ABC123");
  mkdirSync(unrelated);
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const args = ["--import", "tsx", "--input-type=module", "-e"];
  const config = "import c from './vitest.config.ts';";
  const run = (source: string) =>
    spawnSync(process.execPath, [...args, config + source], {
      cwd,
      env: { ...process.env, RUNNER_TEMP: base },
      encoding: "utf8",
    });
  const killed = run("process.kill(process.pid, 'SIGKILL')");
  expect(killed.status).not.toBe(0);
  const stale = readdirSync(base).filter(
    (name) => name !== "ops-vitest-ABC123",
  );
  expect(stale).toHaveLength(1);
  assert.isDefined(stale[0]);
  const copied = join(base, "ops-vitest-DEF456");
  cpSync(join(base, stale[0]), copied, { recursive: true });
  const foreign = join(base, "ops-vitest-XYZ123");
  mkdirSync(foreign);
  const marker = ".mellodifai-ops-vitest-owner";
  const deadOwner = JSON.parse(
    readFileSync(join(base, stale[0], marker), "utf8"),
  );
  writeFileSync(
    join(foreign, marker),
    JSON.stringify({
      ...deadOwner,
      dir: foreign,
      host: deadOwner.host + "-other",
    }),
  );
  const live = run(`import { spawnSync } from 'node:child_process';
    import { existsSync } from 'node:fs';
    const nested = spawnSync(process.execPath, ${JSON.stringify([...args, config])});
    process.exitCode = nested.status === 0 && existsSync(c.cacheDir) ? 0 : 1;`);
  expect(live.status, live.stderr).toBe(0);
  expect(existsSync(foreign)).toBe(true);
  expect(existsSync(copied)).toBe(true);
  expect(existsSync(unrelated)).toBe(true);
  expect(existsSync(join(base, stale[0]))).toBe(false);
});
