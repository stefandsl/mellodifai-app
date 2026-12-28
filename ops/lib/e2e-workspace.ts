import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { runtimePath } from "./envs.js";

export function workspacePath(runtime: string, id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id))
    throw new Error("Invalid E2E workspace ID");
  return runtimePath(join(runtime, "e2e-servers", `web-${id}`));
}

// Playwright force-kills the server process tree on Windows. The runner
// outlives that tree and can remove its own stage even after a forced stop.
export function stagedServerCommand(runtime: string, port: number) {
  const id = randomUUID();
  const target = workspacePath(runtime, id);
  process.once("exit", () => rmSync(target, { recursive: true, force: true }));
  return `pnpm --workspace-root ops e2e-server.ts ${port} ${id}`;
}
