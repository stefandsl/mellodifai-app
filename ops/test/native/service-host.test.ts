import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { realRunner } from "../../lib/run.js";
import { testTempBase } from "../temp-base.js";

it.skipIf(process.platform !== "win32")(
  "restarts a crashing hosted process five times and then stops",
  async () => {
    const root = mkdtempSync(join(testTempBase(), "native-host-test-"));
    const witness = join(root, "attempts.txt");
    const entry = join(root, "crash.cjs");
    const stateFile = join(root, "logs/worker.pid.json");
    mkdirSync(join(root, "logs"));
    // The child crashes 100 ms after start, sooner than a WMI query answers under load: the
    // host must read what it needs before the child runs, or it dies with its child.
    writeFileSync(
      entry,
      `require('node:fs').appendFileSync(${JSON.stringify(witness)}, Date.now() + '\\n'); setTimeout(() => process.exit(7), ${lifeMs});`,
    );
    try {
      const manifest = join(root, "worker.launch.json");
      writeFileSync(
        manifest,
        JSON.stringify({
          root,
          command: process.execPath,
          arguments: '"crash.cjs"',
          cwd: root,
          state: stateFile,
          stdout: join(root, "logs/worker.log"),
          stderr: join(root, "logs/worker.error.log"),
          backoffMs,
        }),
      );
      const result = await realRunner(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          fileURLToPath(
            new URL("../../native-service-host.ps1", import.meta.url),
          ),
          "-Manifest",
          manifest,
        ],
        { cwd: root, env: { TEMP: root, TMP: root } },
      );
      expect(result.code, result.stderr).toBe(1);
      const starts = existsSync(witness)
        ? readFileSync(witness, "utf8").trim().split("\n").map(Number)
        : [];
      expect(starts, "one start and five restarts").toHaveLength(6);
      expect(existsSync(stateFile), "state removed at the restart limit").toBe(
        false,
      );
      for (let restart = 0; restart < 5; restart++)
        expect(
          (starts[restart + 1] ?? 0) - (starts[restart] ?? 0),
        ).toBeGreaterThanOrEqual(lifeMs + backoffMs * 2 ** restart);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  180_000,
);

const lifeMs = 100;
const backoffMs = 500;
