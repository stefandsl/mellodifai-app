import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  buildStepSpawnOptions,
  desktopBuildSteps,
  detachedSpawnOptions,
  runSpawnOptions,
  tsxLoaderUrl,
  workerArgs,
} from "../lib/desktop.js";
import { typescriptArgs } from "../lib/native/plan.js";
import { postgresHostScript } from "../lib/native/postgres-host.js";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (rel: string) => readFileSync(join(repo, rel), "utf8");

/** Extract each `spawn(...)` call body (up to the matching `)`) from TypeScript source. */
function extractSpawnCalls(source: string): string[] {
  const calls: string[] = [];
  const pattern = /\bspawn\s*\(/g;
  for (const match of source.matchAll(pattern)) {
    const start = match.index;
    const open = source.indexOf("(", start);
    if (open < 0) continue;
    let depth = 0;
    let quote: string | null = null;
    let inLineComment = false;
    let inBlockComment = false;
    let escaped = false;
    let end = open;
    for (let i = open; i < source.length; i++) {
      const ch = source[i] as string;
      const next = source[i + 1];
      if (inLineComment) {
        if (ch === "\n") inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (escaped) {
        escaped = false;
        continue;
      }
      if (quote) {
        if (ch === "\\") escaped = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === "/" && next === "/") {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    calls.push(source.slice(start, end));
  }
  return calls;
}

describe("desktop and native spawn sites keep Windows consoles hidden", () => {
  it("ops/desktop.ts run() uses runSpawnOptions with windowsHide: true", () => {
    expect(runSpawnOptions("E:/app")).toEqual({
      cwd: "E:/app",
      windowsHide: true,
    });
    expect(read("ops/desktop.ts")).toContain(
      "spawn(cmd, args, runSpawnOptions(cwd))",
    );
  });

  it("ops/desktop.ts spawnDetached() uses detachedSpawnOptions with windowsHide: true and log fd stdio", () => {
    const env = { MELLODIFAI_ROOT: "E:/data" };
    expect(detachedSpawnOptions("E:/app", env, 7)).toEqual({
      cwd: "E:/app",
      env,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", 7, 7],
    });
    expect(read("ops/desktop.ts")).toContain(
      "detachedSpawnOptions(cwd, env, fd)",
    );
  });

  it("ops/desktop.ts ensureWorker() uses node --import <tsx loader> instead of tsx/cli", () => {
    const loader = tsxLoaderUrl(join(repo, "apps", "worker", "package.json"));
    expect(loader).toMatch(/^file:\/\/\/.*\/tsx\/dist\/loader\.mjs$/);
    const args = workerArgs("E:/app/apps/worker", loader);
    expect(args).toEqual([
      "--import",
      loader,
      join("E:/app/apps/worker", "src", "main.ts"),
      "--stack=desktop",
    ]);
    expect(args.join(" ")).not.toContain("cli.mjs");
    const desktop = read("ops/desktop.ts");
    expect(desktop).toContain("workerArgs(workerDir, tsxLoader)");
    expect(desktop).not.toContain("tsx/cli");
  });

  it("ops/desktop.ts ensureBuild() uses buildStepSpawnOptions with windowsHide: true and --import tsx loader", () => {
    const env = { NODE_ENV: "production" };
    expect(buildStepSpawnOptions("E:/app/apps/web", env)).toEqual({
      cwd: "E:/app/apps/web",
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const loader = tsxLoaderUrl(join(repo, "ops", "package.json"));
    const steps = desktopBuildSteps({
      tsxLoader: loader,
      webDir: "E:/app/apps/web",
      next: "E:/next",
    });
    expect(steps[0]?.args.slice(0, 2)).toEqual(["--import", loader]);
    expect(read("ops/desktop.ts")).toContain(
      "buildStepSpawnOptions(webDir, buildEnv)",
    );
  });

  it("ops/lib/native/postgres-host.ts spawns the restricted launcher with windowsHide: true and detached: false", () => {
    const calls: Array<{
      cmd: string;
      args: string[];
      opts: Record<string, unknown>;
    }> = [];
    const fakeChild = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
    });
    const fakeProcess = Object.assign(new EventEmitter(), {
      argv: ["node", "powershell.exe", "-File", "restricted.ps1"],
      send: () => {},
      exit: () => {},
    });
    runInNewContext(postgresHostScript, {
      require: (id: string) => {
        if (id !== "node:child_process")
          throw new Error(`Unexpected require: ${id}`);
        return {
          spawn: (
            cmd: string,
            args: string[],
            opts: Record<string, unknown>,
          ) => {
            calls.push({ cmd, args, opts });
            return fakeChild;
          },
        };
      },
      process: fakeProcess,
      console,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.opts).toMatchObject({
      windowsHide: true,
      detached: false,
    });
    const ps1 = read("ops/native/restricted.ps1");
    expect(ps1).toContain("STARTF_USESHOWWINDOW");
    expect(ps1).toContain("wShowWindow = SW_HIDE");
  });

  it("ops/lib/run.ts realRunner passes windowsHide: true", () => {
    const calls = extractSpawnCalls(read("ops/lib/run.ts"));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/windowsHide:\s*true/);
  });

  it("ops/lib/native/lease.ts acquireLease passes windowsHide: true", () => {
    const calls = extractSpawnCalls(read("ops/lib/native/lease.ts"));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/windowsHide:\s*true/);
  });

  it("ops/lib/native/postgres.ts pgCtlOnce and postgresService pass windowsHide: true", () => {
    const calls = extractSpawnCalls(read("ops/lib/native/postgres.ts"));
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call).toMatch(/windowsHide:\s*true/);
      expect(call).toMatch(/detached:\s*true/);
    }
  });

  it("ops/lib/native/processes.ts childService and runLogged pass windowsHide: true", () => {
    const calls = extractSpawnCalls(read("ops/lib/native/processes.ts"));
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call).toMatch(/windowsHide:\s*true/);
  });

  it("ops/lib/native/stack.ts startNative uses typescriptArgs (--import) with windowsHide: true", () => {
    const args = typescriptArgs("E:/ops/supervisor.ts");
    expect(args[0]).toBe("--import");
    expect(args[1]).toMatch(/^file:\/\/\/.*\/tsx\/dist\/loader\.mjs$/);
    const calls = extractSpawnCalls(read("ops/lib/native/stack.ts"));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("typescriptArgs(supervisorEntry)");
    expect(calls[0]).toMatch(/windowsHide:\s*true/);
    expect(calls[0]).toMatch(/detached:\s*true/);
  });

  it("audits every spawn call in ops/desktop.ts, ops/lib/desktop.ts, ops/lib/run.ts and ops/lib/native/*", () => {
    const nativeFiles = readdirSync(join(repo, "ops/lib/native"))
      .filter((name) => name.endsWith(".ts"))
      .map((name) => `ops/lib/native/${name}`);
    const audited = [
      "ops/desktop.ts",
      "ops/lib/desktop.ts",
      "ops/lib/run.ts",
      ...nativeFiles,
    ];
    let totalSpawns = 0;
    for (const rel of audited) {
      const calls = extractSpawnCalls(read(rel));
      for (const call of calls) {
        totalSpawns++;
        // Edge app window and default-browser fallback are the only allowed visible GUI launches.
        if (
          rel === "ops/desktop.ts" &&
          (call.startsWith("spawn(edge,") ||
            call.startsWith('spawn("rundll32.exe",'))
        )
          continue;
        const hidden =
          /windowsHide:\s*true/.test(call) ||
          /runSpawnOptions\(|detachedSpawnOptions\(|buildStepSpawnOptions\(/.test(
            call,
          );
        expect(hidden, `${rel}: ${call}`).toBe(true);
      }
    }
    expect(totalSpawns).toBeGreaterThanOrEqual(11);
  });
});
