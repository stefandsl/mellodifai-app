import { execFileSync, spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  buildStepSpawnOptions,
  desktopBuildSteps,
  desktopPaths,
  detachedSpawnOptions,
  runSpawnOptions,
  tsxLoaderUrl,
  workerArgs,
} from "../lib/desktop.js";
import { typescriptArgs } from "../lib/native/plan.js";
import { postgresHostScript } from "../lib/native/postgres-host.js";
import { realRunner } from "../lib/run.js";
import type { runStack } from "../stack.js";
import { installedMedia } from "./native/fixtures.js";
import { testTempBase } from "./temp-base.js";

const repo = fileURLToPath(new URL("../../", import.meta.url));

/** Direct child process names of `parentPid` via Toolhelp32 (fast, no PowerShell startup). */
function childProcessNames(parentPid: number): string[] {
  const script = [
    "import importlib.util, json",
    `spec = importlib.util.spec_from_file_location('w', ${JSON.stringify(join(repo, "apps/windows/test/watch-windows.py"))})`,
    "w = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(w)",
    "procs = w.snapshot_processes()",
    `kids = [name for pid, (ppid, name) in procs.items() if ppid == ${parentPid}]`,
    "print(json.dumps(kids))",
  ].join("\n");
  const out = execFileSync("python", ["-B", "-c", script], {
    encoding: "utf8",
    windowsHide: true,
  });
  return JSON.parse(out) as string[];
}

async function waitForLog(
  logPath: string,
  needle: string,
  timeoutMs = 15_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const content = readFileSync(logPath, "utf8");
    if (content.includes(needle)) return content;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(
    `Timed out waiting for ${needle} in ${logPath}:\n${readFileSync(logPath, "utf8")}`,
  );
}

describe("desktop and native spawn behavior keeps Windows consoles hidden", () => {
  it("spawns workerArgs() detached and hidden as one node.exe with no child node.exe", async () => {
    const dir = mkdtempSync(join(testTempBase(), "mdf-worker-tree-"));
    const workerDir = join(dir, "worker");
    const logPath = join(dir, "worker.log");
    mkdirSync(join(workerDir, "src"), { recursive: true });
    writeFileSync(
      join(workerDir, "src", "main.ts"),
      [
        "const pid: number = process.pid;",
        "console.log('WORKER_READY pid=' + pid + ' args=' + process.argv.slice(2).join(','));",
        "const timer = setInterval(() => { if (require('node:fs').existsSync('stop')) clearInterval(timer); }, 50);",
      ].join("\n"),
      "utf8",
    );
    const loader = tsxLoaderUrl(join(repo, "apps", "worker", "package.json"));
    const args = workerArgs(workerDir, loader);
    expect(args).toEqual([
      "--import",
      loader,
      join(workerDir, "src", "main.ts"),
      "--stack=desktop",
    ]);
    const fd = openSync(logPath, "a");
    const child = spawn(
      process.execPath,
      args,
      detachedSpawnOptions(workerDir, { ...process.env }, fd),
    );
    closeSync(fd);
    const closed = once(child, "close");
    try {
      expect(child.pid).toBeGreaterThan(0);
      const output = await waitForLog(logPath, "WORKER_READY");
      expect(output).toContain(`pid=${child.pid}`);
      expect(output).toContain("args=--stack=desktop");
      const kids = childProcessNames(child.pid as number);
      expect(kids.filter((name) => name === "node.exe")).toEqual([]);
      expect(
        kids.filter(
          (name) => name === "conhost.exe" || name === "openconsole.exe",
        ),
      ).toEqual([]);
    } finally {
      writeFileSync(join(workerDir, "stop"), "");
      await closed;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 20_000);

  it("runs desktopBuildSteps and typescriptArgs directly in-process via --import tsx loader", async () => {
    const dir = mkdtempSync(join(testTempBase(), "mdf-build-step-"));
    const webDir = join(dir, "web");
    mkdirSync(join(webDir, "scripts"), { recursive: true });
    writeFileSync(
      join(webDir, "scripts", "validate-recipes.ts"),
      "const ok: boolean = true; console.log('VALIDATED:' + ok + ':' + process.pid);\n",
      "utf8",
    );
    const loader = tsxLoaderUrl(join(repo, "ops", "package.json"));
    const steps = desktopBuildSteps({
      tsxLoader: loader,
      webDir,
      next: join(dir, "next.js"),
    });
    expect(steps[0]?.args.slice(0, 2)).toEqual(["--import", loader]);
    expect(typescriptArgs("E:/ops/supervisor.ts").slice(0, 2)).toEqual([
      "--import",
      loader,
    ]);
    try {
      const stdout = await new Promise<string>((done, reject) => {
        const child = spawn(
          process.execPath,
          steps[0]?.args ?? [],
          buildStepSpawnOptions(webDir, { ...process.env }),
        );
        let out = "";
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
          out += chunk;
        });
        child.on("error", reject);
        child.on("close", (code) =>
          code === 0 ? done(out) : reject(new Error(`exit ${code}`)),
        );
      });
      expect(stdout).toMatch(/VALIDATED:true:\d+/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it("passes the desktop log callback on all three runStack calls in ops/desktop.ts", async () => {
    const dir = mkdtempSync(join(testTempBase(), "mdf-desktop-log-"));
    mkdirSync(join(dir, "logs"), { recursive: true });
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    vi.stubEnv("MELLODIFAI_ROOT", dir);
    vi.resetModules();
    try {
      const desktop = await import("../desktop.js");
      const cache = join(dir, "cache/native");
      vi.stubEnv("MELLODIFAI_NATIVE_CACHE", cache);
      const ffmpeg = installedMedia(cache, "ffmpeg");
      const paths = desktopPaths();
      mkdirSync(paths.stack, { recursive: true });
      writeFileSync(paths.webEnv, "MDF_DESKTOP=1");
      expect(desktop.webEnv().MDF_FFMPEG?.replaceAll("\\", "/")).toMatch(
        /\/bin\/ffmpeg\.exe$/u,
      );
      writeFileSync(join(ffmpeg, ".mdf-artifact.json"), "{}");
      expect(desktop.webEnv().MDF_FFMPEG).toBe("");
      expect(desktop.webEnv().MDF_FFPROBE).toBe("");
      const calls: Array<{
        cmd: string;
        env: string;
        hasLog: boolean;
        logFn?: ((line: string) => void) | undefined;
      }> = [];
      const fakeStack: typeof runStack = async (cmd, env, flags = {}) => {
        calls.push({
          cmd,
          env,
          hasLog: typeof flags.log === "function",
          logFn: flags.log,
        });
        flags.log?.(`native-${cmd}-message`);
        return undefined;
      };
      let installed = false;
      const checkTools = (() => {
        if (!installed) {
          installed = true;
          throw new Error("missing");
        }
        return {} as ReturnType<
          typeof import("../lib/native/build.js").nativeTools
        >;
      }) as typeof import("../lib/native/build.js").nativeTools;

      await desktop.ensureComponents(fakeStack, checkTools);
      await desktop.startStack(fakeStack, checkTools);
      await desktop.stopStack(fakeStack);

      expect(calls.map((c) => [c.cmd, c.env, c.hasLog])).toEqual([
        ["install", "desktop", true],
        ["start", "desktop", true],
        ["stop", "desktop", true],
      ]);
      expect(stderr).not.toHaveBeenCalled();

      // r6 still has the core stack. Retry a failed new media download on the next start.
      const all = vi
        .fn(checkTools)
        .mockImplementationOnce(() => {
          throw Error("yt-dlp missing");
        })
        .mockImplementationOnce(() => {
          throw Error("yt-dlp missing");
        });
      const download = vi.fn(fakeStack).mockRejectedValueOnce(Error("offline"));
      await desktop.ensureComponents(download, all, checkTools);
      await desktop.ensureComponents(download, all, checkTools);
      expect(download).toHaveBeenCalledTimes(2);
      const day = new Date().toISOString().slice(0, 10);
      const desktopLog = readFileSync(
        join(dir, "logs", `desktop-${day}.log`),
        "utf8",
      );
      expect(desktopLog).toContain("native-install-message");
      expect(desktopLog).toContain("native-start-message");
      expect(desktopLog).toContain("native-stop-message");
    } finally {
      stderr.mockRestore();
      vi.unstubAllEnvs();
      vi.resetModules();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps child consoles hidden in runSpawnOptions and realRunner", async () => {
    expect(runSpawnOptions("E:/app")).toEqual({
      cwd: "E:/app",
      windowsHide: true,
    });
    const result = await realRunner(process.execPath, [
      "-e",
      "console.log(process.stdout.isTTY ? 'tty' : 'hidden')",
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe("hidden");
  });

  it("spawns the restricted PostgreSQL launcher with windowsHide: true and detached: false", () => {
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
  });
});
