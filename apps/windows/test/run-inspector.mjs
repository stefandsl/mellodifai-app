import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const INSPECTOR_TIMEOUT_MS = 30_000;

export function runInspector(script, ...args) {
  const runner = fileURLToPath(new URL("./run-inspector.py", import.meta.url));
  try {
    return execFileSync(
      "python",
      ["-B", runner, String(INSPECTOR_TIMEOUT_MS), ...args],
      {
        input: script,
        encoding: "utf8",
        windowsHide: true,
        timeout: INSPECTOR_TIMEOUT_MS,
      },
    );
  } catch (error) {
    if (error.code === "ETIMEDOUT")
      throw new Error(
        `Windows inspector exceeded its ${INSPECTOR_TIMEOUT_MS} ms deadline`,
        { cause: error },
      );
    throw error;
  }
}
