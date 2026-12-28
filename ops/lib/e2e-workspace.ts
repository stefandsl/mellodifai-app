import { randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, join, relative } from "node:path";
import { runtimePath } from "./envs.js";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const ownerSuffix = ".owner.json";

export function workspacePath(runtime: string, id: string) {
  if (!uuid.test(id)) throw new Error("Invalid E2E workspace ID");
  return runtimePath(join(runtime, "e2e-servers", `web-${id}`));
}

function plainRoot(root: string) {
  return (
    lstatSync(root, { throwIfNoEntry: false })?.isDirectory() &&
    relative(root, realpathSync(root)) === ""
  );
}

function removeStage(target: string) {
  try {
    if (!plainRoot(dirname(target))) return;
    const stage = lstatSync(target, { throwIfNoEntry: false });
    if (stage && !stage.isDirectory()) return;
    if (stage) rmSync(target, { recursive: true, force: true });
    rmSync(target + ownerSuffix, { force: true });
  } catch {
    console.warn("E2E workspace cleanup failed; leaving stage for a later run");
  }
}

function confirmedDead(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

function sweep(root: string) {
  if (!plainRoot(root)) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (
      !entry.isFile() ||
      !entry.name.startsWith("web-") ||
      !entry.name.endsWith(ownerSuffix)
    )
      continue;
    const name = entry.name.slice(0, -ownerSuffix.length);
    if (!uuid.test(name.slice(4))) continue;
    const target = join(root, name);
    try {
      const owner = JSON.parse(readFileSync(target + ownerSuffix, "utf8"));
      if (
        owner.target === target &&
        owner.host === hostname() &&
        confirmedDead(owner.server) &&
        confirmedDead(owner.runner)
      )
        removeStage(target);
    } catch {
      // Another process may still be publishing or removing the marker.
    }
  }
}

export function createWorkspace(
  runtime: string,
  id: string,
  runner = process.pid,
) {
  const target = workspacePath(runtime, id);
  const root = dirname(target);
  let ancestor = root;
  while (
    !lstatSync(ancestor, { throwIfNoEntry: false }) &&
    dirname(ancestor) !== ancestor
  )
    ancestor = dirname(ancestor);
  if (!plainRoot(ancestor))
    throw new Error("E2E workspace root must be a plain directory");
  mkdirSync(root, { recursive: true });
  sweep(root);
  if (lstatSync(target, { throwIfNoEntry: false }))
    throw new Error("E2E workspace already exists");
  // Keep ownership outside the tree so a partial recursive removal can be swept later.
  writeFileSync(
    target + ownerSuffix,
    JSON.stringify({ target, host: hostname(), server: process.pid, runner }),
    { flag: "wx" },
  );
  process.once("exit", () => removeStage(target));
  mkdirSync(target);
  return target;
}

// Playwright can force-kill the server tree before its exit handler runs.
export function stagedServerCommand(runtime: string, port: number) {
  const id = randomUUID();
  const target = workspacePath(runtime, id);
  sweep(dirname(target));
  process.once("exit", () => removeStage(target));
  return `pnpm --workspace-root ops e2e-server.ts ${port} ${id} ${process.pid}`;
}
