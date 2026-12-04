import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, win32 } from "node:path";

/** Base directory for temporary test folders, outside C: on owner PCs and CI. */
export function testTempBase(): string {
  const root = process.env.MELLODIFAI_ROOT;
  const candidates = [
    process.env.RUNNER_TEMP,
    process.env.TEMP,
    tmpdir(),
    root && resolve(root, "tmp"),
  ];
  const location = candidates.find(
    (path) =>
      path &&
      (process.platform !== "win32" || !/^c:/i.test(win32.resolve(path))),
  );
  const base = resolve(location ?? "E:/mellodifai/tmp");
  mkdirSync(base, { recursive: true });
  return base;
}
