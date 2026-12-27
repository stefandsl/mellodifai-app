import {
  execFile,
  spawn as nodeSpawn,
  type SpawnOptions,
} from "node:child_process";
import { rename, rm } from "node:fs/promises";
import { join, parse, win32 } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import { mediaTool } from "@mellodifai/shared/media-tools";
import { preflightPaidJob } from "./job-tools.js";
import { FREE_KEY_CALLS } from "./providers/paid.js";
import { workerTempDir } from "./runtime.js";
import { childEnvironment, type Secrets } from "./secrets.js";

const paidProviders: Record<string, string> = {
  KIE_API_KEY: "kie",
  OPENROUTER_API_KEY: "openrouter",
  LYRICS_OPENROUTER_KEY: "openrouter",
  GROQ_API_KEY: "groq",
  HIGGSFIELD_API_KEY: "higgsfield",
};
export const PAID_SECRET_NAMES = Object.keys(paidProviders);

export class EnginePreflightError extends Error {}

export class EngineAuthorizationError extends Error {}

type Child = {
  pid?: number | undefined;
  kill?(signal?: NodeJS.Signals): boolean;
  stdout?: NodeJS.ReadableStream | null;
  stderr?: NodeJS.ReadableStream | null;
  once(event: "close", listener: (code: number | null) => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
};
export type Spawn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => Child;
export type EngineOptions = {
  onStderr?: (line: string) => void;
  allowNonZero?: boolean;
  clearOutputs?: string[];
  env?: Record<string, string>;
  // Names from secrets.values this child may see; every other secret stays out of its environment.
  secretEnv?: string[];
  entryIds?: string[];
  freeCall?: (typeof FREE_KEY_CALLS)[number];
  outputs?: string[];
  cwd?: string;
};
const spawnTool: Spawn = (command, args, options) =>
  nodeSpawn(mediaTool(command, options.env), args, options);
type Dependencies = {
  validateEntries?: (
    entries: string[],
    providers: string[],
  ) => Promise<boolean>;
  secrets?: Secrets;
  spawn?: Spawn;
  log: (line: string) => Promise<void>;
  report?: (line: string) => void;
  env?: Record<string, string>;
  signal?: AbortSignal;
  killTree?: (child: Child) => Promise<void>;
};

export async function killTree(
  child: Child,
  secrets?: Secrets,
  processGroup = false,
): Promise<void> {
  if (process.platform === "win32" && child.pid) {
    // PowerShell 7 uses a native process snapshot. On busy render PCs taskkill
    // can spend several seconds enumerating unrelated processes before cancelling.
    if (processGroup) {
      try {
        await promisify(execFile)(
          "pwsh.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `[Diagnostics.Process]::GetProcessById(${child.pid}).Kill($true)`,
          ],
          {
            windowsHide: true,
            env: {
              ...childEnvironment(process.env, secrets),
              POWERSHELL_TELEMETRY_OPTOUT: "1",
            },
          },
        );
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    await new Promise<void>((resolve, reject) => {
      const killer = nodeSpawn(
        "taskkill.exe",
        ["/PID", String(child.pid), "/T", "/F"],
        {
          shell: false,
          windowsHide: true,
          env: childEnvironment(process.env, secrets),
        },
      );
      killer.once("error", reject);
      killer.once("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`taskkill exited ${code}`)),
      );
    });
  } else if (processGroup && child.pid) process.kill(-child.pid, "SIGKILL");
  else child.kill?.("SIGKILL");
}

export class Engine {
  private readonly running = new Set<Promise<unknown>>();
  constructor(private readonly dependencies: Dependencies) {}
  private report(message: string) {
    try {
      (this.dependencies.report ?? console.error)(message);
    } catch {
      /* A diagnostic sink must not reject cleanup. */
    }
  }
  async settled(): Promise<void> {
    await Promise.allSettled([...this.running]);
  }
  withWorkspace(
    workspace: string,
    log = this.dependencies.log,
    signal = this.dependencies.signal,
  ): Engine {
    return new Engine({
      ...this.dependencies,
      log,
      ...(signal ? { signal } : {}),
      env: { ...this.dependencies.env, ENGINE_WORKSPACE: workspace },
    });
  }
  async run(
    command: string,
    args: string[],
    options: EngineOptions = {},
  ): Promise<{ code: number }> {
    const execution = this.execute(command, args, options);
    this.running.add(execution);
    try {
      return await execution;
    } finally {
      this.running.delete(execution);
    }
  }
  private async execute(
    command: string,
    args: string[],
    options: EngineOptions,
  ): Promise<{ code: number }> {
    const { signal } = this.dependencies;
    signal?.throwIfAborted();
    // .cmd shims require a shell. Reject them (and npx) explicitly; callers use node with the CLI JS path.
    if (
      /\.(cmd|bat)$/iu.test(command) ||
      /^npx(?:\.exe)?$/iu.test(win32.basename(command))
    ) {
      throw new Error(
        "Shell shims are unsupported: use node <path to remotion CLI js> instead of npx or .cmd",
      );
    }
    const env = {
      ...childEnvironment(
        {
          ...process.env,
          ...this.dependencies.env,
          ...options.env,
        },
        this.dependencies.secrets,
      ),
      ...Object.fromEntries(
        (options.secretEnv ?? []).flatMap((name) => {
          const value = this.dependencies.secrets?.values[name];
          return value ? [[name, value]] : [];
        }),
      ),
      PYTHONIOENCODING: "utf-8",
      TMP: workerTempDir(),
      TEMP: workerTempDir(),
      TMPDIR: workerTempDir(),
      MELLODIFAI_ENV_ONLY: "1",
    };
    const providers = [
      ...new Set(
        [...(options.secretEnv ?? []), ...Object.keys(env)].flatMap((name) => {
          const provider = paidProviders[name.toUpperCase()];
          return provider ? [provider] : [];
        }),
      ),
    ];
    let paidChild = false;
    if (providers.length) {
      const freeOperation =
        options.freeCall === "kie:balance-refresh"
          ? "credit"
          : options.freeCall?.slice(4);
      const free =
        providers.every((provider) => provider === "kie") &&
        options.freeCall &&
        (FREE_KEY_CALLS as readonly string[]).includes(options.freeCall) &&
        /^(node)(?:\.exe)?$/iu.test(win32.basename(command)) &&
        args[0]?.replaceAll("\\", "/") === "tools/kie.mjs" &&
        ["credit", "job", "wait", "lyrics-ts"].includes(freeOperation ?? "") &&
        args[1] === freeOperation;
      if (!free) {
        paidChild = true;
        let authorized = false;
        try {
          if (
            options.entryIds?.length &&
            options.entryIds.every((id) => id.trim())
          )
            authorized =
              (await this.dependencies.validateEntries?.(
                options.entryIds,
                providers,
              )) ?? false;
        } catch (cause) {
          throw new EngineAuthorizationError(
            "Paid secret spend entry validation failed",
            { cause },
          );
        }
        if (!authorized)
          throw new EngineAuthorizationError(
            "Paid secret requires a matching open spend entry or free call",
          );
      }
    }
    const parts = new Map(
      (options.outputs ?? []).map((file) => {
        const { dir, name, ext } = parse(file);
        return [file, join(dir, `${name}.part${ext}`)];
      }),
    );
    const staged = args.map((arg) => parts.get(arg) ?? arg);
    if (/^(python|py)(?:\.exe)?$/iu.test(win32.basename(command))) {
      if (staged[0] === "-I") staged.shift();
      if (staged[0] === "-B") staged.shift();
      if (staged[0] === "-X" && staged[1] === "utf8") staged.splice(0, 2);
      staged.unshift("-I", "-B", "-X", "utf8");
    }
    for (const file of [
      ...parts.keys(),
      ...parts.values(),
      ...(options.clearOutputs ?? []),
    ])
      await rm(file, { force: true });
    signal?.throwIfAborted();
    if (paidChild) {
      try {
        await preflightPaidJob();
      } catch (cause) {
        throw new EnginePreflightError(
          cause instanceof Error ? cause.message : String(cause),
          { cause },
        );
      }
    }
    const child = (this.dependencies.spawn ?? spawnTool)(command, staged, {
      shell: false,
      windowsHide: true,
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env,
    });
    let logs = Promise.resolve();
    const tail: string[] = [];
    let logError: unknown;
    const emit = (line: string) => {
      line = this.dependencies.secrets?.redact(line) ?? line;
      tail.push(line);
      if (tail.length > 20) tail.shift();
      logs = logs
        .then(() => this.dependencies.log(line))
        .catch((error: unknown) => {
          logError = error;
          this.report("Engine log delivery failed");
        });
    };
    const flushes = [child.stdout, child.stderr].map((source) => {
      const decoder = new StringDecoder("utf8");
      let remainder = "";
      const deliver = (line: string) => {
        if (source === child.stderr)
          options.onStderr?.(this.dependencies.secrets?.redact(line) ?? line);
        emit(line);
      };
      const consume = (text: string) => {
        const lines = `${remainder}${text}`.split(/\r\n|\n|\r/u);
        remainder = lines.pop() ?? "";
        for (const line of lines) if (line) deliver(line);
      };
      source?.on("data", (chunk: Buffer | string) =>
        consume(typeof chunk === "string" ? chunk : decoder.write(chunk)),
      );
      return () => {
        consume(decoder.end());
        if (remainder) deliver(remainder);
        remainder = "";
      };
    });
    let kill: Promise<void> | undefined;
    const closed = new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code ?? 1));
    });
    let abortReject: (error: Error) => void = () => {};
    const aborted = new Promise<never>((_resolve, reject) => {
      abortReject = reject;
    });
    const abort = () => {
      kill = Promise.resolve()
        .then(() =>
          this.dependencies.killTree
            ? this.dependencies.killTree(child)
            : killTree(child, this.dependencies.secrets),
        )
        .catch(() => {
          this.report("Child process tree termination failed");
        });
      void kill
        .then(() => abortReject(new Error("Engine execution aborted")))
        .catch(() => {});
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    try {
      const code = await Promise.race([closed, aborted]);
      for (const flush of flushes) flush();
      await logs;
      signal?.throwIfAborted();
      if (logError) throw new Error("Engine log delivery failed");
      if (code !== 0 && !options.allowNonZero)
        throw new Error(
          `${staged[0]?.endsWith("render.mjs") ? "Remotion" : command} exited ${code}\n${tail.join("\n")}`,
        );
      if (code === 0)
        for (const [file, part] of parts) await rename(part, file);
      return { code };
    } finally {
      signal?.removeEventListener("abort", abort);
      await kill;
      for (const flush of flushes) flush();
      await logs;
    }
  }
}
