// Entry point of every MellodifAI shortcut and of the installer. Plain Node, no packages:
// it runs before the app's dependencies exist. Layout of an install (docs/windows-app.md):
//   <install>\node\node.exe   <install>\pnpm\   <install>\app\ (this release)   <install>\data\
import { spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

export const LAUNCHER_READY_PIPE_ENV = "MELLODIFAI_LAUNCHER_READY_PIPE";
export const LAUNCHER_READY_SIGNAL = "ready\n";

/** Tells the GUI launcher (MellodifAI.exe) that the app window has opened so it can close
 * its startup status card immediately instead of waiting for post-launch sign-in cleanup. */
export function signalLauncherReady(env = process.env) {
  const pipePath = env?.[LAUNCHER_READY_PIPE_ENV]?.trim();
  if (!pipePath) return false;
  let fd;
  try {
    fd = openSync(pipePath, constants.O_WRONLY);
    writeSync(fd, LAUNCHER_READY_SIGNAL);
    return true;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

export function layout(here) {
  const app = resolve(here, "..", "..", "..");
  const install = dirname(app);
  return {
    install,
    app,
    data: join(install, "data"),
    pnpm: join(install, "pnpm", "bin", "pnpm.cjs"),
    desktop: join(app, "ops", "desktop.ts"),
  };
}

/** Every process of the app keeps temp files and tool caches (Go, npm, pnpm, XDG) in the
 * data folder, whatever the owner's own settings say (they often point at C:). */
export function childEnv(paths, env = process.env) {
  const temp = join(paths.data, "tmp");
  const cache = join(paths.data, "cache");
  const own = {
    MELLODIFAI_ROOT: paths.data,
    MELLODIFAI_NATIVE_CACHE: join(cache, "native"),
    MELLODIFAI_RUNTIME: "native",
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    npm_config_cache: join(cache, "npm"),
    npm_config_store_dir: join(cache, "pnpm"),
    GOPATH: join(cache, "go", "path"),
    GOCACHE: join(cache, "go", "build"),
    GOMODCACHE: join(cache, "go", "mod"),
    XDG_CACHE_HOME: join(cache, "xdg"),
    XDG_DATA_HOME: join(cache, "xdg-data"),
    XDG_STATE_HOME: join(cache, "xdg-state"),
    XDG_CONFIG_HOME: join(cache, "xdg-config"),
    PATH: `${dirname(process.execPath)};${env.PATH ?? env.Path ?? ""}`,
    CI: "true",
  };
  // Windows names ignore case: drop the parent's spelling of every name set here.
  const names = new Set(Object.keys(own).map((name) => name.toUpperCase()));
  const parent = Object.fromEntries(
    Object.entries(env).filter(([name]) => !names.has(name.toUpperCase())),
  );
  return { ...parent, ...own };
}

export function installArgs(paths) {
  return [
    paths.pnpm,
    "install",
    "--frozen-lockfile",
    "--ignore-scripts",
    "--store-dir",
    join(paths.data, "cache", "pnpm"),
    "--config.confirmModulesPurge=false",
  ];
}

/** The data folder may be deleted only when it is this install's own `data` folder, next to
 * the app that ships this script, and never a drive root. */
export function removableData(paths) {
  const data = resolve(paths.data);
  return (
    basename(data).toLowerCase() === "data" &&
    resolve(dirname(data)).toLowerCase() ===
      resolve(paths.install).toLowerCase() &&
    resolve(paths.install) !== resolve(paths.install, "..") &&
    existsSync(join(paths.app, "apps", "windows", "src", "run.mjs"))
  );
}

/** The last step of an uninstall that deletes the data: only after the controller stopped
 * everything (`stopped` is its exit code), and 0 only when the folder is really gone. The
 * uninstaller keeps the data on any other result. */
export function removeData(stopped, paths, remove = rmSync) {
  if (stopped !== 0) return stopped;
  if (!removableData(paths)) return 1;
  try {
    remove(paths.data, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 500,
    });
  } catch (error) {
    console.error(`Non riesco a eliminare tutti i dati: ${error.message}`);
  }
  return existsSync(paths.data) ? 1 : 0;
}

/** What the controller runs: the installer's "install" is setup (new) or update. */
export function desktopCommand(command, args, ownerExists) {
  const own = args.filter((a) => a !== "--unattended");
  if (command !== "install") return [command, ...own];
  return ownerExists
    ? ["update", ...own.filter((a) => a === "--no-browser")]
    : ["setup", ...own];
}

/** Which windows wait for Enter: errors always, readable results too, never at logon
 * or under a silent installer (whose console still looks interactive). */
export function shouldPause(command, code, interactive, args = []) {
  if (!interactive || command === "autostart" || args.includes("--unattended"))
    return false;
  return code !== 0 || ["status", "backup", "restore"].includes(command);
}

/** File URL of the tsx ESM loader: loading via `node --import` avoids the tsx CLI
 * wrapper, which spawns a second node.exe with its own visible console on Windows. */
export function tsxLoaderUrl(appDir) {
  return pathToFileURL(
    createRequire(join(appDir, "ops", "package.json")).resolve("tsx"),
  ).href;
}

/** Arguments for launching ops/desktop.ts directly under Node with the tsx loader. */
export function desktopArgs(paths, tsxLoader, command, args, ownerExists) {
  return [
    "--import",
    tsxLoader,
    paths.desktop,
    ...desktopCommand(command, args, ownerExists),
  ];
}

/** Spawn options for child processes launched by run.mjs: always keep any console hidden. */
export function childSpawnOptions(paths, env, stdio = "inherit") {
  return {
    cwd: paths.app,
    env,
    stdio,
    windowsHide: true,
  };
}

/** Spawn options for pnpm during setup: keep hidden and send raw output to the log file. */
export function pnpmSpawnOptions(paths, env, logFd) {
  return childSpawnOptions(paths, env, ["ignore", logFd, logFd]);
}

function exec(args, paths, env, run = spawn) {
  return new Promise((done) => {
    const child = run(process.execPath, args, childSpawnOptions(paths, env));
    child.on("error", () => done(1));
    child.on("close", (code) => done(code ?? 1));
  });
}

export function execToLog(args, paths, env, logFile, run = spawn) {
  mkdirSync(dirname(logFile), { recursive: true });
  const fd = openSync(logFile, "a");
  return new Promise((done) => {
    let child;
    try {
      child = run(process.execPath, args, pnpmSpawnOptions(paths, env, fd));
    } catch {
      closeSync(fd);
      done(1);
      return;
    }
    const finish = (code) => {
      try {
        closeSync(fd);
      } catch {}
      done(code);
    };
    child.on("error", () => finish(1));
    child.on("close", (code) => finish(code ?? 1));
  });
}

export async function runMain(argv = process.argv.slice(2), deps = {}) {
  const [command = "start", ...args] = argv;
  const paths = deps.paths ?? layout(dirname(fileURLToPath(import.meta.url)));
  const env = deps.env ?? childEnv(paths);
  const run = deps.run ?? spawn;
  const interactive = deps.interactive ?? Boolean(process.stdin.isTTY);
  const report = join(paths.data, "install-result.txt");
  mkdirSync(env.TEMP, { recursive: true });
  if (interactive) process.title = "MellodifAI";
  let code = 0;
  if (command === "install" || !existsSync(join(paths.app, "node_modules"))) {
    const logs = join(paths.data, "logs");
    mkdirSync(logs, { recursive: true });
    const setupLog = join(logs, "setup.log");
    if (command === "install") {
      appendFileSync(
        setupLog,
        `${new Date().toISOString()} Avvio preparazione.\n`,
      );
      env.MELLODIFAI_INSTALL_REPORT = "1";
      writeFileSync(
        report,
        `Preparazione interrotta.\r\n${setupLog}`,
        "utf16le",
      );
    }
    console.log(
      "Installo i componenti di MellodifAI (serve Internet, qualche minuto)...",
    );
    code = await execToLog(installArgs(paths), paths, env, setupLog, run);
    if (code !== 0 && command === "install") {
      const reason = `Installazione dei pacchetti non riuscita (pnpm, codice ${code}).`;
      appendFileSync(setupLog, `${new Date().toISOString()} ${reason}\n`);
      writeFileSync(report, `${reason}\r\n${setupLog}`, "utf16le");
    }
    if (code !== 0)
      console.error(
        "\nInstallazione dei componenti non riuscita. Riprova la preparazione.",
      );
  }
  if (code === 0) {
    const loader = deps.tsxLoader ?? tsxLoaderUrl(paths.app);
    const owner = existsSync(join(paths.data, "config", "owner.json"));
    code = await exec(
      desktopArgs(paths, loader, command, args, owner),
      paths,
      env,
      run,
    );
  }
  if (command === "install" && code === 0) rmSync(report, { force: true });
  // After the controller stopped everything that holds files in data\: Node removes
  // read-only files (Go's module cache) and paths longer than 260 characters, which the
  // uninstaller's own RMDir leaves behind.
  if (command === "remove-data") code = removeData(code, paths);
  if (shouldPause(command, code, interactive, args)) {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    await rl.question("\nPremi Invio per chiudere questa finestra.");
    rl.close();
  }
  return code;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = await runMain();
