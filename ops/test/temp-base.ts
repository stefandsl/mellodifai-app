import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

/** Base directory for temporary test folders, outside C: on owner PCs and CI. */
export function testTempBase(): string {
  const candidates = [process.env.RUNNER_TEMP, process.env.TEMP, tmpdir()];
  const location = candidates.find(
    (path) =>
      path && (process.platform !== "win32" || !/^c:/i.test(resolve(path))),
  );
  const base = resolve(location ?? "E:/mellodifai/tmp");
  mkdirSync(base, { recursive: true });
  return base;
}
