import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { LAUNCHER_READY_PIPE_ENV } from "../../../ops/lib/desktop.ts";
import {
  findMakensis,
  fontsSource,
  verifyNodeBinary,
  versionName,
} from "../src/build.mjs";
import { decodePng, ICON_SIZES, pngToIco, resize } from "../src/icon.mjs";
import {
  buildLauncher,
  findMsvc,
  IMAGE_SUBSYSTEM_WINDOWS_GUI,
  LAUNCHER_SOURCE,
  peSubsystem,
} from "../src/launcher.mjs";
import * as runModule from "../src/run.mjs";
import {
  childEnv,
  childSpawnOptions,
  desktopArgs,
  desktopCommand,
  execToLog,
  installArgs,
  layout,
  pnpmSpawnOptions,
  removableData,
  removeData,
  runMain,
  shouldPause,
  tsxLoaderUrl,
} from "../src/run.mjs";

function runInspector(script, ...args) {
  const runner = fileURLToPath(new URL("./run-inspector.py", import.meta.url));
  return execFileSync("python", ["-B", runner, ...args], {
    input: script,
    encoding: "utf8",
    windowsHide: true,
  });
}

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
/** A PNG using every filter type, so the decoder's predictors are exercised. */
function png(width, height, pixel) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const stride = width * 4;
  const plain = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) plain.set(pixel(x, y), (y * width + x) * 4);
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const filter = y % 5;
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? plain[y * stride + x - 4] : 0;
      const b = y > 0 ? plain[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? plain[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c;
      const paeth =
        Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
          ? a
          : Math.abs(p - b) <= Math.abs(p - c)
            ? b
            : c;
      const predictor = [0, a, b, (a + b) >> 1, paeth][filter];
      raw[y * (stride + 1) + 1 + x] =
        (plain[y * stride + x] - predictor) & 0xff;
    }
  }
  return {
    file: Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
    plain,
  };
}

describe("icon", () => {
  const pixel = (x, y) => [x * 7, y * 5, (x + y) * 3, x < 2 ? 0 : 255];

  it("decodes all five PNG filters exactly", () => {
    const { file, plain } = png(10, 10, pixel);
    const image = decodePng(file);
    expect([image.width, image.height]).toEqual([10, 10]);
    expect(Buffer.compare(image.pixels, plain)).toBe(0);
  });

  it("writes only classic DIB entries, which NSIS keeps", () => {
    const { file } = png(64, 64, pixel);
    const ico = pngToIco(file, [32, 16]);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);
    for (let index = 0; index < 2; index++) {
      const size = ico.readUInt32LE(6 + index * 16 + 8);
      const offset = ico.readUInt32LE(6 + index * 16 + 12);
      expect(ico.readUInt32LE(offset)).toBe(40); // BITMAPINFOHEADER, not a PNG signature
      expect(ico.readUInt16LE(offset + 14)).toBe(32);
      expect(offset + size).toBeLessThanOrEqual(ico.length);
    }
    expect(ico[6]).toBe(32);
  });

  it("marks transparent pixels in the AND mask and stores 256 as 0", () => {
    const { file } = png(256, 256, pixel);
    const ico = pngToIco(file, [256]);
    expect(ico[6]).toBe(0);
    const offset = ico.readUInt32LE(18);
    const maskStart = offset + 40 + 256 * 256 * 4;
    // Bottom-up rows: the first mask byte is the last image row, x 0..7; x 0-1 are transparent.
    expect(ico[maskStart]).toBe(0b11000000);
  });

  it("averages without darkening transparent edges", () => {
    const image = {
      width: 2,
      height: 1,
      pixels: Buffer.from([255, 0, 0, 255, 0, 0, 0, 0]),
    };
    expect([...resize(image, 1).pixels]).toEqual([255, 0, 0, 128]);
  });

  it("builds the shipped icon from the app's logo at every size", () => {
    const logo = readFileSync(
      new URL("../../web/app/icon.png", import.meta.url),
    );
    const ico = pngToIco(logo);
    expect(ico.readUInt16LE(4)).toBe(ICON_SIZES.length);
  });
});

describe("shortcut shim", () => {
  const here = "E:\\MellodifAI\\app\\apps\\windows\\src";
  const paths = layout(here);

  it("deletes the data only after a clean stop and says so only when it is gone", () => {
    const install = mkdtempSync(join(tmpdir(), "mdf-win-"));
    const real = layout(join(install, "app", "apps", "windows", "src"));
    mkdirSync(join(install, "app", "apps", "windows", "src"), {
      recursive: true,
    });
    writeFileSync(
      join(install, "app", "apps", "windows", "src", "run.mjs"),
      "",
    );
    const seed = () => {
      mkdirSync(join(real.data, "pgdata"), { recursive: true });
      writeFileSync(join(real.data, "pgdata", "PG_VERSION"), "17");
    };
    seed();
    // The controller could not stop the database: the data stays.
    expect(removeData(1, real)).toBe(1);
    expect(existsSync(join(real.data, "pgdata", "PG_VERSION"))).toBe(true);
    // A delete that leaves files behind is a failure, not a success.
    expect(removeData(0, real, () => {})).toBe(1);
    expect(existsSync(real.data)).toBe(true);
    expect(removeData(0, real)).toBe(0);
    expect(existsSync(real.data)).toBe(false);
    rmSync(install, { recursive: true, force: true });
  });

  it("deletes data only inside a real install, never elsewhere", () => {
    const install = mkdtempSync(join(tmpdir(), "mdf-win-"));
    const real = layout(join(install, "app", "apps", "windows", "src"));
    // No shipped run.mjs next to it: not an install, refuse.
    expect(removableData(real)).toBe(false);
    mkdirSync(join(install, "app", "apps", "windows", "src"), {
      recursive: true,
    });
    writeFileSync(
      join(install, "app", "apps", "windows", "src", "run.mjs"),
      "",
    );
    expect(removableData(real)).toBe(true);
    expect(removableData({ ...real, data: join(install, "app") })).toBe(false);
    expect(removableData({ ...real, data: join(install, "..", "data") })).toBe(
      false,
    );
    expect(removableData(layout("E:\\app\\apps\\windows\\src"))).toBe(false);
  });

  it("finds the install, app and data folders from its own location", () => {
    expect(paths).toEqual({
      install: "E:\\MellodifAI",
      app: "E:\\MellodifAI\\app",
      data: "E:\\MellodifAI\\data",
      pnpm: "E:\\MellodifAI\\pnpm\\bin\\pnpm.cjs",
      desktop: "E:\\MellodifAI\\app\\ops\\desktop.ts",
    });
  });

  it("keeps every cache, temp file and the data root inside the install", () => {
    const env = childEnv(paths, {
      PATH: "C:\\Windows",
      MELLODIFAI_ROOT: "E:\\mellodifai",
    });
    expect(env.MELLODIFAI_ROOT).toBe(paths.data);
    // Never Docker: the app's stack is always the native runtime.
    expect(env.MELLODIFAI_RUNTIME).toBe("native");
    for (const name of [
      "TEMP",
      "TMP",
      "TMPDIR",
      "npm_config_cache",
      "npm_config_store_dir",
    ])
      expect(env[name].startsWith(paths.data)).toBe(true);
    expect(env.PATH.endsWith(";C:\\Windows")).toBe(true);
  });

  it("moves Go, npm, pnpm and XDG caches off the owner's own settings (often on C:)", () => {
    const parent = {
      PATH: "C:\\Windows",
      GOPATH: "C:\\Users\\o\\go",
      GOCACHE: "C:\\Users\\o\\AppData\\Local\\go-build",
      GOMODCACHE: "C:\\Users\\o\\go\\pkg\\mod",
      NPM_CONFIG_CACHE: "C:\\Users\\o\\npm-cache",
      Npm_Config_Store_Dir: "C:\\pnpm-store",
      XDG_CACHE_HOME: "C:\\cache",
    };
    const env = childEnv(paths, parent);
    const cases = new Map();
    for (const [name, value] of Object.entries(env)) {
      const key = name.toUpperCase();
      // Windows names ignore case: two spellings would leave the choice to chance.
      expect(cases.has(key)).toBe(false);
      cases.set(key, value);
    }
    for (const name of [
      "GOPATH",
      "GOCACHE",
      "GOMODCACHE",
      "NPM_CONFIG_CACHE",
      "NPM_CONFIG_STORE_DIR",
      "XDG_CACHE_HOME",
      "XDG_DATA_HOME",
      "XDG_STATE_HOME",
      "XDG_CONFIG_HOME",
    ])
      expect(cases.get(name)?.startsWith(paths.data)).toBe(true);
  });

  it("preserves the launcher ready pipe env var in childEnv and does not duplicate signalLauncherReady in run.mjs", () => {
    const pipe = "\\\\.\\pipe\\mellodifai-ready-test-123";
    const env = childEnv(paths, {
      PATH: "C:\\Windows",
      [LAUNCHER_READY_PIPE_ENV]: pipe,
    });
    expect(env[LAUNCHER_READY_PIPE_ENV]).toBe(pipe);
    expect("signalLauncherReady" in runModule).toBe(false);
  });

  it("installs from the lockfile without running package scripts", () => {
    const args = installArgs(paths);
    expect(args[0]).toBe(paths.pnpm);
    expect(args).toEqual(
      expect.arrayContaining([
        "install",
        "--frozen-lockfile",
        "--ignore-scripts",
      ]),
    );
    expect(args[args.indexOf("--store-dir") + 1]).toBe(
      join(paths.data, "cache", "pnpm"),
    );
  });

  it("turns the installer's step into setup for a new install and update otherwise", () => {
    expect(desktopCommand("install", ["--email", "a@b.it"], false)).toEqual([
      "setup",
      "--email",
      "a@b.it",
    ]);
    expect(
      desktopCommand("install", ["--email", "a@b.it", "--no-browser"], true),
    ).toEqual(["update", "--no-browser"]);
    expect(desktopCommand("stop", [], true)).toEqual(["stop"]);
  });

  it("keeps a window open for errors and results, never at logon", () => {
    expect(shouldPause("start", 1, true)).toBe(true);
    expect(shouldPause("start", 0, true)).toBe(false);
    expect(shouldPause("status", 0, true)).toBe(true);
    expect(shouldPause("autostart", 1, true)).toBe(false);
    expect(shouldPause("start", 1, false)).toBe(false);
    // A console opened by a silent installer looks interactive; it must never wait.
    expect(shouldPause("install", 1, true, ["--unattended"])).toBe(false);
    expect(
      desktopCommand("install", ["--email", "a@b.it", "--unattended"], false),
    ).toEqual(["setup", "--email", "a@b.it"]);
  });

  it("hides child consoles and uses node --import <tsx loader> instead of tsx/cli", () => {
    const repoRoot = resolve(
      fileURLToPath(new URL("../../..", import.meta.url)),
    );
    const env = childEnv(paths, { PATH: "C:\\Windows" });
    expect(childSpawnOptions(paths, env)).toEqual({
      cwd: paths.app,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    expect(pnpmSpawnOptions(paths, env, 9)).toEqual({
      cwd: paths.app,
      env,
      stdio: ["ignore", 9, 9],
      windowsHide: true,
    });
    const loader = tsxLoaderUrl(repoRoot);
    expect(loader).toMatch(/^file:\/\/\/.*\/tsx\/dist\/loader\.mjs$/);
    expect(
      desktopArgs(
        paths,
        loader,
        "install",
        ["--email", "a@b.it", "--unattended"],
        false,
      ),
    ).toEqual([
      "--import",
      loader,
      paths.desktop,
      "setup",
      "--email",
      "a@b.it",
    ]);
    const runSrc = readFileSync(
      new URL("../src/run.mjs", import.meta.url),
      "utf8",
    );
    expect(runSrc).not.toMatch(/windowsHide:\s*false/);
    expect(runSrc).not.toContain("tsx/cli");
  });

  it("sends pnpm output to the setup log file with windowsHide: true", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mdf-runlog-"));
    const logFile = join(dir, "logs", "setup.log");
    const recorded = [];
    try {
      const code = await execToLog(
        [
          "-e",
          "console.log('pnpm stdout line'); console.error('pnpm stderr line');",
        ],
        { ...paths, app: dir },
        process.env,
        logFile,
        (cmd, args, opts) => {
          recorded.push(opts);
          return spawn(cmd, args, opts);
        },
      );
      expect(code).toBe(0);
      expect(recorded).toHaveLength(1);
      expect(recorded[0].windowsHide).toBe(true);
      expect(recorded[0].stdio[0]).toBe("ignore");
      expect(typeof recorded[0].stdio[1]).toBe("number");
      expect(recorded[0].stdio[2]).toBe(recorded[0].stdio[1]);
      const logged = readFileSync(logFile, "utf8");
      expect(logged).toContain("pnpm stdout line");
      expect(logged).toContain("pnpm stderr line");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runMain(install) routes pnpm install through execToLog with file stdio and windowsHide: true", async () => {
    const install = mkdtempSync(join(tmpdir(), "mdf-runmain-"));
    const fakePaths = layout(join(install, "app", "apps", "windows", "src"));
    mkdirSync(fakePaths.app, { recursive: true });
    const calls = [];
    try {
      const code = await runMain(
        ["install", "--email", "a@b.it", "--unattended"],
        {
          paths: fakePaths,
          tsxLoader: "file:///fake/tsx/dist/loader.mjs",
          interactive: false,
          run: (cmd, args, opts) => {
            calls.push({ cmd, args, opts });
            const script =
              calls.length === 1
                ? "console.log('pnpm progress stdout'); console.error('pnpm progress stderr');"
                : "process.exitCode = 0;";
            return spawn(process.execPath, ["-e", script], {
              ...opts,
              cwd: fakePaths.app,
            });
          },
        },
      );
      expect(code).toBe(0);
      expect(calls).toHaveLength(2);
      expect(calls[0].args).toEqual(installArgs(fakePaths));
      expect(calls[0].opts.windowsHide).toBe(true);
      expect(Array.isArray(calls[0].opts.stdio)).toBe(true);
      expect(calls[0].opts.stdio[0]).toBe("ignore");
      expect(typeof calls[0].opts.stdio[1]).toBe("number");
      expect(calls[0].opts.stdio[2]).toBe(calls[0].opts.stdio[1]);
      const setupLog = readFileSync(
        join(fakePaths.data, "logs", "setup.log"),
        "utf8",
      );
      expect(setupLog).toContain("pnpm progress stdout");
      expect(setupLog).toContain("pnpm progress stderr");
      expect(calls[1].opts.windowsHide).toBe(true);
      expect(calls[1].args).toEqual(
        desktopArgs(
          fakePaths,
          "file:///fake/tsx/dist/loader.mjs",
          "install",
          ["--email", "a@b.it", "--unattended"],
          false,
        ),
      );
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  });
});

describe("GUI launcher and visible-window poller", () => {
  it("findMsvc accepts any Visual Studio / Build Tools version with x64 VC tools (not only VS 2022)", () => {
    const calls = [];
    const vs18 = "C:\\Program Files\\Microsoft Visual Studio\\18\\Enterprise";
    const brokenVs =
      "C:\\Program Files\\Microsoft Visual Studio\\19\\Incomplete";
    const found = findMsvc(
      { "ProgramFiles(x86)": "C:\\Program Files (x86)" },
      (_bin, args) => {
        calls.push(args);
        if (args.includes("-version")) return "";
        return `${brokenVs}\r\n${vs18}\r\n`;
      },
      (p) => p === join(vs18, "VC", "Auxiliary", "Build", "vcvars64.bat"),
    );
    expect(found).toBe(vs18);
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toContain("-version");
    expect(calls[0]).toContain(
      "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
    );

    const prereleaseVs =
      "C:\\Program Files\\Microsoft Visual Studio\\18\\Preview";
    const foundPrerelease = findMsvc(
      {},
      (_bin, args) => (args.includes("-prerelease") ? `${prereleaseVs}\n` : ""),
      (p) =>
        p === join(prereleaseVs, "VC", "Auxiliary", "Build", "vcvars64.bat"),
    );
    expect(foundPrerelease).toBe(prereleaseVs);
  });

  it("builds MellodifAI.exe as a GUI-subsystem launcher with no console, Italian status feedback, stop confirmation and log rotation", () => {
    const install = mkdtempSync(join(tmpdir(), "mdf-gui-launcher-"));
    const launcherExe = join(install, "MellodifAI.exe");
    const nodeDir = join(install, "node");
    const srcDir = join(install, "app", "apps", "windows", "src");
    mkdirSync(nodeDir, { recursive: true });
    mkdirSync(srcDir, { recursive: true });
    const watchScript = fileURLToPath(
      new URL("./watch-windows.py", import.meta.url),
    );
    try {
      buildLauncher(launcherExe, { tempBase: tmpdir() });
      expect(peSubsystem(readFileSync(launcherExe))).toBe(
        IMAGE_SUBSYSTEM_WINDOWS_GUI,
      );
      const checkImports = spawnSync(
        "python",
        [
          "-B",
          fileURLToPath(new URL("./check-imports.py", import.meta.url)),
          launcherExe,
        ],
        { encoding: "utf8", windowsHide: true },
      );
      expect(checkImports.status, checkImports.stderr).toBe(0);

      copyFileSync(process.execPath, join(nodeDir, "node.exe"));
      writeFileSync(
        join(srcDir, "run.mjs"),
        [
          "import { execFileSync } from 'node:child_process';",
          "import { existsSync } from 'node:fs';",
          "const hwnd = execFileSync('python', ['-B', '-c', 'import ctypes; print(ctypes.windll.kernel32.GetConsoleWindow())'], { encoding: 'utf8' }).trim();",
          "console.log('ARGS=' + process.argv.slice(2).join(' ') + ' HWND=' + hwnd + ' TTY=' + Boolean(process.stdin.isTTY));",
          "console.error('launcher-stderr-line');",
          "const waitIdx = process.argv.indexOf('--wait-file');",
          "if (waitIdx >= 0 && process.argv[waitIdx + 1]) {",
          "  const sentinel = process.argv[waitIdx + 1];",
          "  const end = Date.now() + 10000;",
          "  while (!existsSync(sentinel) && Date.now() < end) {",
          "    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);",
          "  }",
          "}",
          "if (process.argv.includes('--fail')) process.exitCode = 42;",
        ].join("\n"),
        "utf8",
      );

      // Unattended start: no console, logs stdout+stderr, preserves exit codes.
      const ok = spawnSync(launcherExe, ["start", "--unattended"], {
        windowsHide: false,
      });
      expect(ok.status).toBe(0);
      const logPath = join(install, "data", "logs", "launcher.log");
      const firstLog = readFileSync(logPath, "utf8");
      expect(firstLog).toContain("ARGS=start --unattended HWND=0 TTY=false");
      expect(firstLog).toContain("launcher-stderr-line");

      const fail = spawnSync(launcherExe, ["start", "--unattended", "--fail"], {
        windowsHide: false,
      });
      expect(fail.status).toBe(42);

      // N1: launcher.log rotates to launcher.log.1 once it reaches the 2 MiB cap.
      const rotatedLogPath = `${logPath}.1`;
      const bigHeader = "OLD-LAUNCHER-LOG-HEADER\n";
      writeFileSync(logPath, bigHeader + "x".repeat(2 * 1024 * 1024), "utf8");
      const afterRotate = spawnSync(launcherExe, ["start", "--unattended"], {
        windowsHide: false,
      });
      expect(afterRotate.status).toBe(0);
      expect(existsSync(rotatedLogPath)).toBe(true);
      expect(statSync(rotatedLogPath).size).toBeGreaterThanOrEqual(
        2 * 1024 * 1024,
      );
      expect(readFileSync(rotatedLogPath, "utf8").startsWith(bigHeader)).toBe(
        true,
      );
      const freshLog = readFileSync(logPath, "utf8");
      expect(statSync(logPath).size).toBeLessThan(64 * 1024);
      expect(freshLog).not.toContain("OLD-LAUNCHER-LOG-HEADER");
      expect(freshLog).toContain("ARGS=start --unattended HWND=0 TTY=false");

      // I2: interactive start shows an Italian status window within 1-2 s, watch-windows.py
      // allows only MellodifAIStatusWindow (0 console hits), interactive stop shows the
      // Italian confirmation "MellodifAI è spento." and auto-closes, and autostart stays silent.
      const inspectScript = [
        "import ctypes, json, subprocess, sys, time",
        "from ctypes import wintypes",
        "from pathlib import Path",
        "user32 = ctypes.windll.user32",
        "def win_info(pid):",
        "    found = []",
        "    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)",
        "    def visit(hwnd, _):",
        "        owner = wintypes.DWORD()",
        "        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))",
        "        if owner.value == pid and user32.IsWindowVisible(hwnd):",
        "            t = ctypes.create_unicode_buffer(512)",
        "            c = ctypes.create_unicode_buffer(256)",
        "            user32.GetWindowTextW(hwnd, t, len(t))",
        "            user32.GetClassNameW(hwnd, c, len(c))",
        "            children = []",
        "            @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)",
        "            def visit_child(ch, __):",
        "                ct = ctypes.create_unicode_buffer(512)",
        "                user32.GetWindowTextW(ch, ct, len(ct))",
        "                if ct.value:",
        "                    children.append(ct.value)",
        "                return True",
        "            user32.EnumChildWindows(hwnd, visit_child, 0)",
        "            found.append({'class': c.value, 'title': t.value, 'children': children})",
        "        return True",
        "    user32.EnumWindows(visit, 0)",
        "    return found",
        "exe, install_dir, watch_script = sys.argv[1], sys.argv[2], sys.argv[3]",
        "sentinel = Path(install_dir) / 'release-start.flag'",
        "t0 = time.monotonic()",
        "p_start = subprocess.Popen([exe, 'start', '--wait-file', str(sentinel)])",
        "start_wins = []",
        "start_appear_s = None",
        "probe_hits = None",
        "try:",
        "    deadline = time.monotonic() + 2.0",
        "    while time.monotonic() < deadline:",
        "        start_wins = win_info(p_start.pid)",
        "        if start_wins:",
        "            start_appear_s = time.monotonic() - t0",
        "            break",
        "        time.sleep(0.05)",
        "    probe = subprocess.run([sys.executable, '-B', watch_script, 'probe', '--target', install_dir], capture_output=True, text=True)",
        "    probe_hits = json.loads(probe.stdout)['hits']",
        "finally:",
        "    sentinel.write_text('go', encoding='utf-8')",
        "    start_exit = p_start.wait(timeout=15)",
        "p_stop = subprocess.Popen([exe, 'stop'])",
        "stop_texts = set()",
        "stop_classes = set()",
        "deadline = time.monotonic() + 8.0",
        "while p_stop.poll() is None and time.monotonic() < deadline:",
        "    for w in win_info(p_stop.pid):",
        "        stop_classes.add(w['class'])",
        "        stop_texts.update(w['children'])",
        "    time.sleep(0.05)",
        "stop_exit = p_stop.wait(timeout=10)",
        "auto_sentinel = Path(install_dir) / 'release-auto.flag'",
        "p_auto = subprocess.Popen([exe, 'autostart', '--wait-file', str(auto_sentinel)])",
        "auto_wins = []",
        "try:",
        "    end_auto = time.monotonic() + 0.6",
        "    while time.monotonic() < end_auto:",
        "        auto_wins.extend(win_info(p_auto.pid))",
        "        time.sleep(0.05)",
        "finally:",
        "    auto_sentinel.write_text('go', encoding='utf-8')",
        "    auto_exit = p_auto.wait(timeout=15)",
        "print(json.dumps({",
        "    'startWins': start_wins,",
        "    'startAppearS': start_appear_s,",
        "    'startExit': start_exit,",
        "    'probeHits': probe_hits,",
        "    'stopClasses': sorted(stop_classes),",
        "    'stopTexts': sorted(stop_texts),",
        "    'stopExit': stop_exit,",
        "    'autoWins': auto_wins,",
        "    'autoExit': auto_exit,",
        "}))",
      ].join("\n");
      const uiOut = runInspector(
        inspectScript,
        launcherExe,
        install,
        watchScript,
      );
      const ui = JSON.parse(uiOut);
      expect(ui.startExit).toBe(0);
      expect(ui.startAppearS).not.toBeNull();
      expect(ui.startAppearS).toBeLessThan(1.5);
      const startStatusWin = ui.startWins.find(
        (w) => w.class === "MellodifAIStatusWindow",
      );
      expect(startStatusWin).toBeDefined();
      expect(startStatusWin.title).toBe("MellodifAI");
      expect(startStatusWin.children).toContain(
        "MellodifAI si sta avviando...",
      );
      expect(ui.probeHits).toEqual([]);
      expect(ui.stopExit).toBe(0);
      expect(ui.stopClasses).toContain("MellodifAIStatusWindow");
      expect(ui.stopTexts).toContain("MellodifAI è spento.");
      expect(ui.autoExit).toBe(0);
      expect(ui.autoWins).toEqual([]);
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  }, 30_000);

  it("closes the startup status window on the ready signal while node keeps running, and still closes if node exits or fails first", () => {
    const repoRoot = resolve(
      fileURLToPath(new URL("../../..", import.meta.url)),
    );
    const opsDesktopLibUrl = pathToFileURL(
      join(repoRoot, "ops", "lib", "desktop.ts"),
    ).href;
    const loader = tsxLoaderUrl(repoRoot);
    const install = mkdtempSync(join(tmpdir(), "mdf-gui-ready-"));
    const launcherExe = join(install, "MellodifAI.exe");
    const nodeDir = join(install, "node");
    const srcDir = join(install, "app", "apps", "windows", "src");
    mkdirSync(nodeDir, { recursive: true });
    mkdirSync(srcDir, { recursive: true });
    const helperTs = join(install, "signal-helper.mts");
    try {
      buildLauncher(launcherExe, { tempBase: tmpdir() });
      copyFileSync(process.execPath, join(nodeDir, "node.exe"));
      writeFileSync(
        helperTs,
        [
          "import { existsSync, writeFileSync } from 'node:fs';",
          `import { LAUNCHER_READY_PIPE_ENV, signalLauncherReady } from ${JSON.stringify(opsDesktopLibUrl)};`,
          "const waitForFile = (file: string, maxMs = 15000) => {",
          "  const end = Date.now() + maxMs;",
          "  while (!existsSync(file) && Date.now() < end) {",
          "    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);",
          "  }",
          "};",
          "const arg = (flag: string) => {",
          "  const idx = process.argv.indexOf(flag);",
          "  return idx >= 0 ? process.argv[idx + 1] : null;",
          "};",
          "const signalFlag = arg('--signal-flag');",
          "const signaledFlag = arg('--signaled-flag');",
          "const exitFlag = arg('--exit-flag');",
          "if (signalFlag) {",
          "  waitForFile(signalFlag);",
          "  const pipe = process.env[LAUNCHER_READY_PIPE_ENV];",
          "  const ok = signalLauncherReady(pipe);",
          "  if (signaledFlag) {",
          "    writeFileSync(signaledFlag, JSON.stringify({ ok, pipe: pipe ?? null }), 'utf8');",
          "  }",
          "}",
          "if (exitFlag) waitForFile(exitFlag);",
          "if (process.argv.includes('--fail')) {",
          "  console.error('Errore di prova avvio launcher');",
          "  process.exitCode = 42;",
          "}",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(srcDir, "run.mjs"),
        [
          "import { spawnSync } from 'node:child_process';",
          `const r = spawnSync(process.execPath, ['--import', ${JSON.stringify(loader)}, ${JSON.stringify(helperTs)}, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true });`,
          "process.exitCode = r.status ?? 1;",
        ].join("\n"),
        "utf8",
      );

      const inspectScript = [
        "import ctypes, json, subprocess, sys, time",
        "from ctypes import wintypes",
        "from pathlib import Path",
        "user32 = ctypes.windll.user32",
        "WM_CLOSE = 0x0010",
        "def win_info(pid):",
        "    found = []",
        "    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)",
        "    def visit(hwnd, _):",
        "        owner = wintypes.DWORD()",
        "        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))",
        "        if owner.value == pid and user32.IsWindowVisible(hwnd):",
        "            t = ctypes.create_unicode_buffer(512)",
        "            c = ctypes.create_unicode_buffer(256)",
        "            user32.GetWindowTextW(hwnd, t, len(t))",
        "            user32.GetClassNameW(hwnd, c, len(c))",
        "            children = []",
        "            @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)",
        "            def visit_child(ch, __):",
        "                ct = ctypes.create_unicode_buffer(512)",
        "                user32.GetWindowTextW(ch, ct, len(ct))",
        "                if ct.value:",
        "                    children.append(ct.value)",
        "                return True",
        "            user32.EnumChildWindows(hwnd, visit_child, 0)",
        "            found.append({'hwnd': int(hwnd), 'class': c.value, 'title': t.value, 'children': children})",
        "        return True",
        "    user32.EnumWindows(visit, 0)",
        "    return found",
        "def wait_status_open(pid, timeout=2.5):",
        "    deadline = time.monotonic() + timeout",
        "    while time.monotonic() < deadline:",
        "        wins = [w for w in win_info(pid) if w['class'] == 'MellodifAIStatusWindow']",
        "        if wins:",
        "            return wins",
        "        time.sleep(0.03)",
        "    return []",
        "def wait_status_closed(pid, timeout=2.5):",
        "    t0 = time.monotonic()",
        "    deadline = t0 + timeout",
        "    while time.monotonic() < deadline:",
        "        wins = [w for w in win_info(pid) if w['class'] == 'MellodifAIStatusWindow']",
        "        if not wins:",
        "            return time.monotonic() - t0",
        "        time.sleep(0.03)",
        "    return None",
        "exe, install_dir = sys.argv[1], Path(sys.argv[2])",
        "# 1. Signal path: window closes right after ready signal while node is still running.",
        "sig_flag = install_dir / 'go-signal.flag'",
        "sig_done = install_dir / 'signaled.json'",
        "sig_exit = install_dir / 'go-exit.flag'",
        "p_sig = subprocess.Popen([exe, 'start', '--signal-flag', str(sig_flag), '--signaled-flag', str(sig_done), '--exit-flag', str(sig_exit)])",
        "sig_result = {}",
        "try:",
        "    sig_result['opened'] = bool(wait_status_open(p_sig.pid))",
        "    sig_flag.write_text('1', encoding='utf-8')",
        "    deadline = time.monotonic() + 3.0",
        "    while not sig_done.exists() and time.monotonic() < deadline:",
        "        time.sleep(0.03)",
        "    sig_result['signaled'] = json.loads(sig_done.read_text(encoding='utf-8')) if sig_done.exists() else None",
        "    sig_result['closedAfterSignalS'] = wait_status_closed(p_sig.pid, 2.0)",
        "    sig_result['stillRunningAfterClose'] = (p_sig.poll() is None)",
        "finally:",
        "    sig_exit.write_text('1', encoding='utf-8')",
        "    try:",
        "        sig_result['exitCode'] = p_sig.wait(timeout=10)",
        "    except subprocess.TimeoutExpired:",
        "        p_sig.kill()",
        "        sig_result['exitCode'] = -1",
        "# 2. Fallback path (normal exit without signaling).",
        "ok_exit = install_dir / 'ok-exit.flag'",
        "p_ok = subprocess.Popen([exe, 'start', '--exit-flag', str(ok_exit)])",
        "ok_result = {}",
        "try:",
        "    ok_result['opened'] = bool(wait_status_open(p_ok.pid))",
        "    ok_exit.write_text('1', encoding='utf-8')",
        "    ok_result['exitCode'] = p_ok.wait(timeout=10)",
        "    ok_result['closedOnExit'] = (wait_status_closed(p_ok.pid, 1.0) is not None)",
        "except Exception:",
        "    p_ok.kill()",
        "    raise",
        "# 3. Fallback path (non-zero failure before signaling: closes status window and shows error dialog).",
        "fail_exit = install_dir / 'fail-exit.flag'",
        "p_fail = subprocess.Popen([exe, 'start', '--exit-flag', str(fail_exit), '--fail'])",
        "fail_result = {}",
        "try:",
        "    fail_result['opened'] = bool(wait_status_open(p_fail.pid))",
        "    fail_exit.write_text('1', encoding='utf-8')",
        "    fail_result['statusClosedOnFailS'] = wait_status_closed(p_fail.pid, 3.0)",
        "    deadline = time.monotonic() + 3.0",
        "    err_dialog = None",
        "    while time.monotonic() < deadline:",
        "        dialogs = [w for w in win_info(p_fail.pid) if w['class'] == '#32770']",
        "        if dialogs:",
        "            err_dialog = dialogs[0]",
        "            user32.PostMessageW(err_dialog['hwnd'], WM_CLOSE, 0, 0)",
        "            break",
        "        time.sleep(0.03)",
        "    fail_result['errorDialogTexts'] = err_dialog['children'] if err_dialog else []",
        "    fail_result['exitCode'] = p_fail.wait(timeout=10)",
        "except Exception:",
        "    p_fail.kill()",
        "    raise",
        "finally:",
        "    if p_fail.poll() is None:",
        "        for w in win_info(p_fail.pid):",
        "            user32.PostMessageW(w['hwnd'], WM_CLOSE, 0, 0)",
        "        try:",
        "            p_fail.wait(timeout=2)",
        "        except subprocess.TimeoutExpired:",
        "            p_fail.kill()",
        "print(json.dumps({'signal': sig_result, 'fallbackOk': ok_result, 'fallbackFail': fail_result}))",
      ].join("\n");

      const raw = runInspector(inspectScript, launcherExe, install);
      const res = JSON.parse(raw);

      expect(res.signal.opened).toBe(true);
      expect(res.signal.signaled?.ok).toBe(true);
      expect(res.signal.signaled?.pipe).toMatch(
        /^\\\\\.\\pipe\\mellodifai-ready-/,
      );
      expect(res.signal.closedAfterSignalS).not.toBeNull();
      expect(res.signal.closedAfterSignalS).toBeLessThan(1.5);
      expect(res.signal.stillRunningAfterClose).toBe(true);
      expect(res.signal.exitCode).toBe(0);

      expect(res.fallbackOk.opened).toBe(true);
      expect(res.fallbackOk.exitCode).toBe(0);
      expect(res.fallbackOk.closedOnExit).toBe(true);

      expect(res.fallbackFail.opened).toBe(true);
      expect(res.fallbackFail.statusClosedOnFailS).not.toBeNull();
      expect(res.fallbackFail.statusClosedOnFailS).toBeLessThan(2.0);
      expect(res.fallbackFail.errorDialogTexts.join(" ")).toContain(
        "Errore di prova avvio launcher",
      );
      expect(res.fallbackFail.exitCode).toBe(42);
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  }, 30_000);

  it("logs the real CreateProcessW error code (3) instead of 995 when node.exe is missing on interactive start", () => {
    const install = mkdtempSync(join(tmpdir(), "mdf-gui-missing-node-"));
    const launcherExe = join(install, "MellodifAI.exe");
    try {
      buildLauncher(launcherExe, { tempBase: tmpdir() });
      // Do not create node/node.exe so CreateProcessW fails with ERROR_PATH_NOT_FOUND (3)
      // while interactive start has initialized the ready pipe.
      const inspectScript = [
        "import ctypes, json, subprocess, sys, time",
        "from ctypes import wintypes",
        "user32 = ctypes.windll.user32",
        "WM_CLOSE = 0x0010",
        "def find_dialogs(pid):",
        "    found = []",
        "    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)",
        "    def visit(hwnd, _):",
        "        owner = wintypes.DWORD()",
        "        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))",
        "        if owner.value == pid and user32.IsWindowVisible(hwnd):",
        "            c = ctypes.create_unicode_buffer(256)",
        "            user32.GetClassNameW(hwnd, c, len(c))",
        "            if c.value == '#32770':",
        "                found.append(int(hwnd))",
        "        return True",
        "    user32.EnumWindows(visit, 0)",
        "    return found",
        "p = subprocess.Popen([sys.argv[1], 'start'])",
        "saw_dialog = False",
        "try:",
        "    deadline = time.monotonic() + 5.0",
        "    while p.poll() is None and time.monotonic() < deadline:",
        "        dialogs = find_dialogs(p.pid)",
        "        if dialogs:",
        "            saw_dialog = True",
        "            for hwnd in dialogs:",
        "                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)",
        "            break",
        "        time.sleep(0.03)",
        "    exit_code = p.wait(timeout=10)",
        "finally:",
        "    if p.poll() is None:",
        "        p.kill()",
        "print(json.dumps({'exitCode': exit_code, 'sawDialog': saw_dialog}))",
      ].join("\n");
      const out = JSON.parse(runInspector(inspectScript, launcherExe));
      expect(out.sawDialog).toBe(true);
      expect(out.exitCode).toBe(1);
      const logPath = join(install, "data", "logs", "launcher.log");
      const logged = readFileSync(logPath, "utf8");
      expect(logged).toContain("CreateProcessW failed (3)");
      expect(logged).not.toContain("CreateProcessW failed (995)");
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  }, 30_000);

  it("hardens the ready pipe with a random name, current-user DACL, and refuses a pre-created pipe while falling back to exit closure", () => {
    const install = mkdtempSync(join(tmpdir(), "mdf-gui-pipe-sec-"));
    const launcherExe = join(install, "MellodifAI.exe");
    const squatExe = join(install, "MellodifAI-squat.exe");
    const nodeDir = join(install, "node");
    const srcDir = join(install, "app", "apps", "windows", "src");
    mkdirSync(nodeDir, { recursive: true });
    mkdirSync(srcDir, { recursive: true });
    const testHex = randomBytes(16).toString("hex");
    try {
      buildLauncher(launcherExe, { tempBase: tmpdir() });
      copyFileSync(process.execPath, join(nodeDir, "node.exe"));
      writeFileSync(
        join(srcDir, "run.mjs"),
        [
          "import { existsSync, writeFileSync } from 'node:fs';",
          "const arg = (flag) => {",
          "  const idx = process.argv.indexOf(flag);",
          "  return idx >= 0 ? process.argv[idx + 1] : null;",
          "};",
          "const envOut = arg('--env-out');",
          "const exitFlag = arg('--exit-flag');",
          "if (envOut) {",
          "  writeFileSync(envOut, JSON.stringify({ pipe: process.env.MELLODIFAI_LAUNCHER_READY_PIPE ?? null }), 'utf8');",
          "}",
          "if (exitFlag) {",
          "  const end = Date.now() + 15000;",
          "  while (!existsSync(exitFlag) && Date.now() < end) {",
          "    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);",
          "  }",
          "}",
        ].join("\n"),
        "utf8",
      );

      // Build a test-only wrapper around launcher.c that supplies MDF_TEST_PIPE_HEX to
      // BCryptGenRandom so we can pre-create the exact pipe name and test refusal.
      const wrapperC = join(install, "launcher-squat-wrapper.c");
      const escapedSrc = LAUNCHER_SOURCE.replaceAll("\\", "/");
      writeFileSync(
        wrapperC,
        [
          "#define WIN32_LEAN_AND_MEAN",
          "#include <windows.h>",
          "#include <bcrypt.h>",
          "static NTSTATUS test_fixed_random(BCRYPT_ALG_HANDLE alg, PUCHAR buf, ULONG len, ULONG flags) {",
          "  char hex[65];",
          '  DWORD got = GetEnvironmentVariableA("MDF_TEST_PIPE_HEX", hex, (DWORD)sizeof(hex));',
          "  if (got == len * 2) {",
          "    for (ULONG i = 0; i < len; i++) {",
          "      char c1 = hex[i * 2], c2 = hex[i * 2 + 1];",
          "      unsigned int hi = (c1 >= 'a') ? (unsigned int)(c1 - 'a' + 10) : (unsigned int)(c1 - '0');",
          "      unsigned int lo = (c2 >= 'a') ? (unsigned int)(c2 - 'a' + 10) : (unsigned int)(c2 - '0');",
          "      buf[i] = (UCHAR)((hi << 4) | lo);",
          "    }",
          "    return 0;",
          "  }",
          "  return BCryptGenRandom(alg, buf, len, flags);",
          "}",
          "#define BCryptGenRandom test_fixed_random",
          "// Simulates a pipe that Windows created without the requested DACL.",
          "static HANDLE test_create_pipe(LPCWSTR n, DWORD o, DWORD m, DWORD i, DWORD ob, DWORD ib, DWORD t, LPSECURITY_ATTRIBUTES sa) {",
          '  if (GetEnvironmentVariableA("MDF_TEST_DEFAULT_DACL", NULL, 0)) sa = NULL;',
          "  return CreateNamedPipeW(n, o, m, i, ob, ib, t, sa);",
          "}",
          "#undef CreateNamedPipeW",
          "#define CreateNamedPipeW test_create_pipe",
          `#include "${escapedSrc}"`,
        ].join("\r\n"),
        "utf8",
      );
      buildLauncher(squatExe, { sourcePath: wrapperC, tempBase: tmpdir() });

      const inspectScript = [
        "import ctypes, json, os, subprocess, sys, time",
        "from ctypes import wintypes",
        "from pathlib import Path",
        "kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)",
        "advapi32 = ctypes.WinDLL('advapi32', use_last_error=True)",
        "user32 = ctypes.windll.user32",
        "INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value",
        "kernel32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]",
        "kernel32.CreateFileW.restype = wintypes.HANDLE",
        "kernel32.CreateNamedPipeW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p]",
        "kernel32.CreateNamedPipeW.restype = wintypes.HANDLE",
        "kernel32.CloseHandle.argtypes = [wintypes.HANDLE]",
        "kernel32.LocalFree.argtypes = [ctypes.c_void_p]",
        "kernel32.GetCurrentProcess.restype = wintypes.HANDLE",
        "advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]",
        "advapi32.OpenProcessToken.restype = wintypes.BOOL",
        "advapi32.GetTokenInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]",
        "advapi32.GetTokenInformation.restype = wintypes.BOOL",
        "advapi32.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.LPWSTR)]",
        "advapi32.ConvertSidToStringSidW.restype = wintypes.BOOL",
        "advapi32.GetSecurityInfo.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]",
        "advapi32.GetSecurityInfo.restype = wintypes.DWORD",
        "advapi32.GetSecurityDescriptorControl.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.WORD), ctypes.POINTER(wintypes.DWORD)]",
        "advapi32.GetSecurityDescriptorControl.restype = wintypes.BOOL",
        "advapi32.GetAclInformation.argtypes = [ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.c_int]",
        "advapi32.GetAclInformation.restype = wintypes.BOOL",
        "advapi32.GetAce.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)]",
        "advapi32.GetAce.restype = wintypes.BOOL",
        "advapi32.EqualSid.argtypes = [ctypes.c_void_p, ctypes.c_void_p]",
        "advapi32.EqualSid.restype = wintypes.BOOL",
        "advapi32.IsValidSid.argtypes = [ctypes.c_void_p]",
        "advapi32.IsValidSid.restype = wintypes.BOOL",
        "class ACL_SIZE_INFORMATION(ctypes.Structure):",
        "    _fields_ = [('AceCount', wintypes.DWORD), ('AclBytesInUse', wintypes.DWORD), ('AclBytesFree', wintypes.DWORD)]",
        "class ACE_HEADER(ctypes.Structure):",
        "    _fields_ = [('AceType', ctypes.c_ubyte), ('AceFlags', ctypes.c_ubyte), ('AceSize', wintypes.WORD)]",
        "def sid_string(sid_ptr):",
        "    s = wintypes.LPWSTR()",
        "    assert advapi32.ConvertSidToStringSidW(sid_ptr, ctypes.byref(s))",
        "    try:",
        "        return s.value",
        "    finally:",
        "        kernel32.LocalFree(s)",
        "def with_current_user_sid(fn):",
        "    tok = wintypes.HANDLE()",
        "    assert advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), 0x0008, ctypes.byref(tok))",
        "    try:",
        "        needed = wintypes.DWORD(0)",
        "        advapi32.GetTokenInformation(tok, 1, None, 0, ctypes.byref(needed))",
        "        buf = ctypes.create_string_buffer(needed.value)",
        "        assert advapi32.GetTokenInformation(tok, 1, buf, needed.value, ctypes.byref(needed))",
        "        return fn(ctypes.cast(buf, ctypes.POINTER(ctypes.c_void_p))[0])",
        "    finally:",
        "        kernel32.CloseHandle(tok)",
        "# Resolve the pipe DACL to binary SIDs. SDDL text is not compared because Windows",
        "# writes well-known accounts as aliases (LA for the built-in Administrator).",
        "def pipe_dacl(pipe_name, me_sid_ptr):",
        "    h = kernel32.CreateFileW(pipe_name, 0x00020000, 0, None, 3, 0, None)",
        "    assert h != INVALID_HANDLE_VALUE, f'CreateFileW READ_CONTROL failed: {ctypes.get_last_error()}'",
        "    try:",
        "        dacl = ctypes.c_void_p()",
        "        sd = ctypes.c_void_p()",
        "        rc = advapi32.GetSecurityInfo(h, 6, 4, None, None, ctypes.byref(dacl), None, ctypes.byref(sd))",
        "        assert rc == 0, f'GetSecurityInfo failed: {rc}'",
        "        try:",
        "            control = wintypes.WORD(0)",
        "            rev = wintypes.DWORD(0)",
        "            assert advapi32.GetSecurityDescriptorControl(sd, ctypes.byref(control), ctypes.byref(rev))",
        "            out = {'present': bool(dacl.value), 'protected': bool(control.value & 0x1000), 'aces': []}",
        "            if not dacl.value:",
        "                return out",
        "            info = ACL_SIZE_INFORMATION()",
        "            assert advapi32.GetAclInformation(dacl, ctypes.byref(info), ctypes.sizeof(info), 2)",
        "            for i in range(info.AceCount):",
        "                ace = ctypes.c_void_p()",
        "                assert advapi32.GetAce(dacl, i, ctypes.byref(ace))",
        "                hdr = ACE_HEADER.from_address(ace.value)",
        "                entry = {'type': hdr.AceType, 'sid': None, 'isMe': False}",
        "                # ACCESS_ALLOWED_ACE and ACCESS_DENIED_ACE: header (4), mask (4), then the SID.",
        "                if hdr.AceType in (0, 1):",
        "                    sid_ptr = ace.value + 8",
        "                    assert advapi32.IsValidSid(sid_ptr)",
        "                    entry['sid'] = sid_string(sid_ptr)",
        "                    entry['isMe'] = bool(advapi32.EqualSid(sid_ptr, me_sid_ptr))",
        "                out['aces'].append(entry)",
        "            return out",
        "        finally:",
        "            kernel32.LocalFree(sd)",
        "    finally:",
        "        kernel32.CloseHandle(h)",
        "def status_wins(pid):",
        "    found = []",
        "    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)",
        "    def visit(hwnd, _):",
        "        owner = wintypes.DWORD()",
        "        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))",
        "        if owner.value == pid and user32.IsWindowVisible(hwnd):",
        "            c = ctypes.create_unicode_buffer(256)",
        "            user32.GetClassNameW(hwnd, c, len(c))",
        "            if c.value == 'MellodifAIStatusWindow':",
        "                found.append(int(hwnd))",
        "        return True",
        "    user32.EnumWindows(visit, 0)",
        "    return found",
        "def wait_open(pid, timeout=3.0):",
        "    deadline = time.monotonic() + timeout",
        "    while time.monotonic() < deadline:",
        "        if status_wins(pid): return True",
        "        time.sleep(0.03)",
        "    return False",
        "def wait_closed(pid, timeout=3.0):",
        "    deadline = time.monotonic() + timeout",
        "    while time.monotonic() < deadline:",
        "        if not status_wins(pid): return True",
        "        time.sleep(0.03)",
        "    return False",
        "def wait_json(path, timeout=4.0):",
        "    deadline = time.monotonic() + timeout",
        "    while time.monotonic() < deadline:",
        "        if path.exists():",
        "            try: return json.loads(path.read_text(encoding='utf-8'))",
        "            except Exception: pass",
        "        time.sleep(0.03)",
        "    return None",
        "prod_exe, squat_exe, install_dir, test_hex = sys.argv[1], sys.argv[2], Path(sys.argv[3]), sys.argv[4]",
        "me_sid = with_current_user_sid(sid_string)",
        "# Part 1: production launcher produces random pipe names and a current-user protected DACL.",
        "e1, f1 = install_dir / 'e1.json', install_dir / 'f1.flag'",
        "p1 = subprocess.Popen([prod_exe, 'start', '--env-out', str(e1), '--exit-flag', str(f1)])",
        "try:",
        "    assert wait_open(p1.pid)",
        "    d1 = wait_json(e1)",
        "    pipe1 = d1['pipe'] if d1 else None",
        "    dacl = with_current_user_sid(lambda me: pipe_dacl(pipe1, me)) if pipe1 else None",
        "finally:",
        "    f1.write_text('1', encoding='utf-8')",
        "    rc1 = p1.wait(timeout=10)",
        "e2, f2 = install_dir / 'e2.json', install_dir / 'f2.flag'",
        "p2 = subprocess.Popen([prod_exe, 'start', '--env-out', str(e2), '--exit-flag', str(f2)])",
        "try:",
        "    assert wait_open(p2.pid)",
        "    d2 = wait_json(e2)",
        "    pipe2 = d2['pipe'] if d2 else None",
        "finally:",
        "    f2.write_text('1', encoding='utf-8')",
        "    rc2 = p2.wait(timeout=10)",
        "# Part 2: pre-created pipe with PIPE_UNLIMITED_INSTANCES is refused via FILE_FLAG_FIRST_PIPE_INSTANCE,",
        "# stale env var is cleared, and the status window still closes on process exit fallback.",
        "squat_name = r'\\\\.\\pipe\\mellodifai-ready-' + test_hex",
        "# The squatted pipe has the exact DACL the launcher accepts, so only the flag can refuse it.",
        "class SECURITY_ATTRIBUTES(ctypes.Structure):",
        "    _fields_ = [('nLength', wintypes.DWORD), ('lpSecurityDescriptor', ctypes.c_void_p), ('bInheritHandle', wintypes.BOOL)]",
        "advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p]",
        "advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL",
        "squat_sd = ctypes.c_void_p()",
        "assert advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW('D:P(A;;GA;;;' + me_sid + ')', 1, ctypes.byref(squat_sd), None)",
        "squat_sa = SECURITY_ATTRIBUTES(ctypes.sizeof(SECURITY_ATTRIBUTES), squat_sd, False)",
        "h_squat = kernel32.CreateNamedPipeW(squat_name, 0x00000001, 0x00000008, 255, 0, 256, 0, ctypes.byref(squat_sa))",
        "kernel32.LocalFree(squat_sd)",
        "assert h_squat != INVALID_HANDLE_VALUE, f'pre-create pipe failed: {ctypes.get_last_error()}'",
        "e3, f3 = install_dir / 'e3.json', install_dir / 'f3.flag'",
        "env3 = os.environ.copy()",
        "env3['MDF_TEST_PIPE_HEX'] = test_hex",
        "env3['MELLODIFAI_LAUNCHER_READY_PIPE'] = r'\\\\.\\pipe\\stale-pipe'",
        "try:",
        "    p3 = subprocess.Popen([squat_exe, 'start', '--env-out', str(e3), '--exit-flag', str(f3)], env=env3)",
        "    try:",
        "        squat_opened = wait_open(p3.pid)",
        "        d3 = wait_json(e3)",
        "        squat_pipe = d3['pipe'] if d3 else 'MISSING'",
        "    finally:",
        "        f3.write_text('1', encoding='utf-8')",
        "        rc3 = p3.wait(timeout=10)",
        "        squat_closed = wait_closed(p3.pid)",
        "finally:",
        "    kernel32.CloseHandle(h_squat)",
        "# Part 3: a new pipe whose DACL is not the single-user one is refused by the read-back check.",
        "e4, f4 = install_dir / 'e4.json', install_dir / 'f4.flag'",
        "env4 = os.environ.copy()",
        "env4['MDF_TEST_DEFAULT_DACL'] = '1'",
        "p4 = subprocess.Popen([squat_exe, 'start', '--env-out', str(e4), '--exit-flag', str(f4)], env=env4)",
        "try:",
        "    d4 = wait_json(e4)",
        "    open_dacl_pipe = d4['pipe'] if d4 else 'MISSING'",
        "finally:",
        "    f4.write_text('1', encoding='utf-8')",
        "    rc4 = p4.wait(timeout=10)",
        "print(json.dumps({",
        "    'openDaclPipe': open_dacl_pipe, 'rc4': rc4,",
        "    'meSid': me_sid,",
        "    'pipe1': pipe1, 'pipe2': pipe2, 'rc1': rc1, 'rc2': rc2,",
        "    'dacl': dacl,",
        "    'squatOpened': squat_opened, 'squatPipe': squat_pipe, 'squatClosed': squat_closed, 'rc3': rc3,",
        "}))",
      ].join("\n");

      const res = JSON.parse(
        runInspector(inspectScript, launcherExe, squatExe, install, testHex),
      );
      expect(res.rc1).toBe(0);
      expect(res.rc2).toBe(0);
      expect(res.pipe1).toMatch(
        /^\\\\\.\\pipe\\mellodifai-ready-[0-9a-f]{32}$/,
      );
      expect(res.pipe2).toMatch(
        /^\\\\\.\\pipe\\mellodifai-ready-[0-9a-f]{32}$/,
      );
      expect(res.pipe1).not.toBe(res.pipe2);
      // Exactly one ACE, an allow ACE, and its SID is the current user's SID.
      // A missing DACL, an extra ACE or another user's SID fails here.
      expect(res.dacl).toMatchObject({ present: true, protected: true });
      expect(res.dacl.aces).toEqual([{ type: 0, sid: res.meSid, isMe: true }]);
      expect(res.squatOpened).toBe(true);
      expect(res.squatPipe).toBeNull();
      expect(res.squatClosed).toBe(true);
      expect(res.rc3).toBe(0);
      expect(res.openDaclPipe).toBeNull();
      expect(res.rc4).toBe(0);
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  }, 30_000);

  it("builds MellodifAI.exe cleanly when build, output, icon, and source paths contain non-ASCII characters, % and &", () => {
    const base = mkdtempSync(join(tmpdir(), "mdf-path-"));
    const trickyDir = join(base, "café 日本語 100% %TEMP% & R&D");
    const outDir = join(trickyDir, "out & bin 50% café");
    const tempDir = join(trickyDir, "tmp %PATH% & 日本語");
    const srcCopy = join(trickyDir, "launcher %1 & café.c");
    const iconCopy = join(trickyDir, "icon %TEMP% & café 日本語.ico");
    const outExe = join(outDir, "MellodifAI.exe");
    mkdirSync(trickyDir, { recursive: true });
    try {
      copyFileSync(LAUNCHER_SOURCE, srcCopy);
      const logo = readFileSync(
        new URL("../../web/app/icon.png", import.meta.url),
      );
      writeFileSync(iconCopy, pngToIco(logo));

      const built = buildLauncher(outExe, {
        iconPath: iconCopy,
        tempBase: tempDir,
        sourcePath: srcCopy,
      });
      expect(built).toBe(resolve(outExe));
      expect(existsSync(outExe)).toBe(true);
      expect(peSubsystem(readFileSync(outExe))).toBe(
        IMAGE_SUBSYSTEM_WINDOWS_GUI,
      );

      // Verify the icon compiled by rc.exe from the special-character path is embedded
      // directly in outExe (LoadLibraryExW does not expand %TEMP% like shell32 ExtractIconExW).
      const iconCheck = spawnSync(
        "python",
        [
          "-B",
          "-c",
          [
            "import ctypes, sys",
            "k = ctypes.WinDLL('kernel32', use_last_error=True)",
            "k.LoadLibraryExW.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_uint32]",
            "k.LoadLibraryExW.restype = ctypes.c_void_p",
            "k.FindResourceW.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]",
            "k.FindResourceW.restype = ctypes.c_void_p",
            "k.FreeLibrary.argtypes = [ctypes.c_void_p]",
            "mod = k.LoadLibraryExW(sys.argv[1], None, 0x00000002)",
            "assert mod, f'LoadLibraryExW failed: {ctypes.get_last_error()}'",
            "try:",
            "    res = k.FindResourceW(mod, ctypes.c_void_p(1), ctypes.c_void_p(14))",
            "    print(1 if res else 0)",
            "finally:",
            "    k.FreeLibrary(mod)",
          ].join("\n"),
          outExe,
        ],
        { encoding: "utf8", windowsHide: true },
      );
      expect(iconCheck.status, iconCheck.stderr).toBe(0);
      expect(Number(iconCheck.stdout.trim())).toBe(1);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }, 30_000);

  it("watch-windows.py flags consoles/dialogs, allows only MellodifAIStatusWindow, and enforces heartbeat/errors", () => {
    const watchScript = fileURLToPath(
      new URL("./watch-windows.py", import.meta.url),
    );
    const probe = execFileSync(
      "python",
      [
        "-B",
        "-c",
        [
          "import importlib.util, json",
          `spec = importlib.util.spec_from_file_location('w', ${JSON.stringify(watchScript)})`,
          "w = importlib.util.module_from_spec(spec)",
          "spec.loader.exec_module(w)",
          "target = r'V:\\MellodifAI-App'",
          "procs = {",
          "  100: (4, 'node.exe'),",
          "  101: (100, 'conhost.exe'),",
          "  102: (100, 'openconsole.exe'),",
          "  103: (100, 'powershell.exe'),",
          "  104: (4, 'mellodifai.exe'),",
          "  200: (1, 'windowsterminal.exe'),",
          "  300: (1, 'msedge.exe'),",
          "  400: (1, 'mellodifai-setup-1.exe'),",
          "  500: (1, 'windowsterminal.exe'),",
          "}",
          "paths = {",
          "  100: r'v:\\mellodifai-app\\node\\node.exe',",
          "  101: r'c:\\windows\\system32\\conhost.exe',",
          "  102: r'c:\\program files\\windowsapps\\openconsole.exe',",
          "  103: r'c:\\windows\\system32\\windowspowershell\\v1.0\\powershell.exe',",
          "  104: r'v:\\mellodifai-app\\mellodifai.exe',",
          "  200: r'c:\\program files\\windowsapps\\windowsterminal.exe',",
          "  300: r'c:\\program files (x86)\\microsoft\\edge\\application\\msedge.exe',",
          "  400: r'd:\\runner\\build\\mellodifai-setup-1.exe',",
          "  500: r'c:\\program files\\windowsapps\\windowsterminal.exe',",
          "}",
          "wins = [",
          "  (1, 100, r'V:\\MellodifAI-App\\node\\node.exe', 'ConsoleWindowClass'),",
          "  (2, 101, 'conhost', 'ConsoleWindowClass'),",
          "  (3, 102, 'openconsole', 'PseudoConsoleWindow'),",
          "  (4, 103, 'powershell', 'ConsoleWindowClass'),",
          "  (5, 200, r'V:\\MellodifAI-App\\node\\node.exe', 'CASCADIA_HOSTING_WINDOW_CLASS'),",
          "  (6, 300, 'MellodifAI', 'Chrome_WidgetWin_1'),",
          "  (7, 400, 'Installazione di MellodifAI', '#32770'),",
          "  (8, 500, 'Windows PowerShell', 'CASCADIA_HOSTING_WINDOW_CLASS'),",
          "  (9, 104, 'MellodifAI', 'MellodifAIStatusWindow'),",
          "  (10, 104, 'MellodifAI', 'ConsoleWindowClass'),",
          "  (11, 100, 'spoof', 'MellodifAIStatusWindow'),",
          "]",
          "hits_with_oc = w.classify_windows(wins, procs, lambda p: paths.get(p, ''), target)",
          "# Without openconsole under target, unrelated WindowsTerminal (500) must not match.",
          "procs_no_oc = {k: v for k, v in procs.items() if k != 102}",
          "wins_no_oc = [x for x in wins if x[1] != 102]",
          "hits_no_oc = w.classify_windows(wins_no_oc, procs_no_oc, lambda p: paths.get(p, ''), target)",
          "print(json.dumps({'with_oc': hits_with_oc, 'no_oc': hits_no_oc}))",
        ].join("\n"),
      ],
      { encoding: "utf8", windowsHide: true },
    );
    const { with_oc: withOc, no_oc: noOc } = JSON.parse(probe);
    expect(withOc.map((h) => [h.pid, h.reason, h.class])).toEqual([
      [100, "installed-process", "ConsoleWindowClass"],
      [101, "console-ancestor", "ConsoleWindowClass"],
      [102, "console-ancestor", "PseudoConsoleWindow"],
      [103, "shell-ancestor", "ConsoleWindowClass"],
      [200, "console-title-target", "CASCADIA_HOSTING_WINDOW_CLASS"],
      [500, "windows-terminal-openconsole", "CASCADIA_HOSTING_WINDOW_CLASS"],
      [104, "installed-process", "ConsoleWindowClass"],
      [100, "installed-process", "MellodifAIStatusWindow"],
    ]);
    expect(noOc.map((h) => [h.pid, h.reason, h.class])).toEqual([
      [100, "installed-process", "ConsoleWindowClass"],
      [101, "console-ancestor", "ConsoleWindowClass"],
      [103, "shell-ancestor", "ConsoleWindowClass"],
      [200, "console-title-target", "CASCADIA_HOSTING_WINDOW_CLASS"],
      [104, "installed-process", "ConsoleWindowClass"],
      [100, "installed-process", "MellodifAIStatusWindow"],
    ]);

    const tmp = mkdtempSync(join(tmpdir(), "mdf-watch-cli-"));
    try {
      const hitsFile = join(tmp, "hits.jsonl");
      const statusFile = join(tmp, "status.json");
      const freshStatus = {
        polls: 5,
        hits: 0,
        errors: [],
        errorCount: 0,
        lastPollAt: "2026-12-02T01:00:00+00:00",
        stoppedAt: "2026-12-02T01:00:01+00:00",
        stoppedCleanly: true,
      };
      writeFileSync(statusFile, JSON.stringify(freshStatus), "utf8");
      writeFileSync(hitsFile, "", "utf8");
      expect(
        spawnSync(
          "python",
          [
            "-B",
            watchScript,
            "assert-clean",
            "--out",
            hitsFile,
            "--status-file",
            statusFile,
            "--min-polls",
            "5",
            "--max-stale-seconds",
            "5",
            "--stop-requested-at",
            "2026-12-02T01:00:02+00:00",
            "--require-clean-stop",
          ],
          { windowsHide: true },
        ).status,
      ).toBe(0);

      // M1: stale heartbeat (> 5 s before stop) must fail assert-clean.
      expect(
        spawnSync(
          "python",
          [
            "-B",
            watchScript,
            "assert-clean",
            "--out",
            hitsFile,
            "--status-file",
            statusFile,
            "--min-polls",
            "5",
            "--max-stale-seconds",
            "5",
            "--stop-requested-at",
            "2026-12-02T01:00:12+00:00",
            "--require-clean-stop",
          ],
          { windowsHide: true },
        ).status,
      ).toBe(1);

      // M1: unclean stop (crashed before stop file) must fail --require-clean-stop.
      writeFileSync(
        statusFile,
        JSON.stringify({ ...freshStatus, stoppedCleanly: false }),
        "utf8",
      );
      expect(
        spawnSync(
          "python",
          [
            "-B",
            watchScript,
            "assert-clean",
            "--out",
            hitsFile,
            "--status-file",
            statusFile,
            "--require-clean-stop",
          ],
          { windowsHide: true },
        ).status,
      ).toBe(1);

      // M1: poll() catches exceptions, records them in status.json, and assert-clean fails on them.
      const errOut = join(tmp, "err-hits.jsonl");
      const errStatus = join(tmp, "err-status.json");
      const errStop = join(tmp, "err.stop");
      writeFileSync(errStop, "1", "utf8");
      const watchCrashRun = spawnSync(
        "python",
        [
          "-B",
          "-c",
          [
            "import importlib.util, types",
            `spec = importlib.util.spec_from_file_location('w', ${JSON.stringify(watchScript)})`,
            "w = importlib.util.module_from_spec(spec)",
            "spec.loader.exec_module(w)",
            "def boom(_target): raise RuntimeError('injected-poll-boom')",
            "w.scan_once = boom",
            `rc = w.cmd_watch(types.SimpleNamespace(target=${JSON.stringify(tmp)}, out=${JSON.stringify(errOut)}, stop_file=${JSON.stringify(errStop)}, status_file=${JSON.stringify(errStatus)}, interval_ms=50))`,
            "raise SystemExit(rc)",
          ].join("\n"),
        ],
        { windowsHide: true },
      );
      expect(watchCrashRun.status).toBe(1);
      const recordedStatus = JSON.parse(readFileSync(errStatus, "utf8"));
      expect(recordedStatus.errorCount).toBeGreaterThan(0);
      expect(recordedStatus.errors[0].error).toContain("injected-poll-boom");
      expect(
        spawnSync(
          "python",
          [
            "-B",
            watchScript,
            "assert-clean",
            "--out",
            errOut,
            "--status-file",
            errStatus,
          ],
          { windowsHide: true },
        ).status,
      ).toBe(1);

      // Reset to clean status to verify assert-detected vs assert-clean.
      writeFileSync(statusFile, JSON.stringify(freshStatus), "utf8");
      expect(
        spawnSync(
          "python",
          [
            "-B",
            watchScript,
            "assert-detected",
            "--out",
            hitsFile,
            "--status-file",
            statusFile,
          ],
          { windowsHide: true },
        ).status,
      ).toBe(1);

      writeFileSync(
        hitsFile,
        `${JSON.stringify({ pid: 100, reason: "installed-process" })}\n`,
        "utf8",
      );
      expect(
        spawnSync(
          "python",
          [
            "-B",
            watchScript,
            "assert-clean",
            "--out",
            hitsFile,
            "--status-file",
            statusFile,
          ],
          { windowsHide: true },
        ).status,
      ).toBe(1);
      expect(
        spawnSync(
          "python",
          [
            "-B",
            watchScript,
            "assert-detected",
            "--out",
            hitsFile,
            "--status-file",
            statusFile,
          ],
          { windowsHide: true },
        ).status,
      ).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("windows-installer workflow polls through uninstall, checks poller liveness, and resets LASTEXITCODE in negative control", () => {
    const workflow = readFileSync(
      new URL(
        "../../../.github/workflows/windows-installer.yml",
        import.meta.url,
      ),
      "utf8",
    );
    const uninstallIdx = workflow.indexOf(
      "- name: Uninstall and verify data removal",
    );
    const stopPollerIdx = workflow.indexOf(
      "- name: Stop window poller and assert no visible consoles appeared",
    );
    const negControlIdx = workflow.indexOf(
      "- name: Prove the window check fails on a visible console",
    );
    const failedPageIdx = workflow.indexOf(
      "- name: Verify the failed preparation page",
    );
    expect(uninstallIdx).toBeGreaterThan(0);
    expect(stopPollerIdx).toBeGreaterThan(uninstallIdx);
    expect(negControlIdx).toBeGreaterThan(stopPollerIdx);
    expect(failedPageIdx).toBeGreaterThan(negControlIdx);

    const stopBlock = workflow.slice(stopPollerIdx, negControlIdx);
    expect(stopBlock).toContain("Get-Process -Id $pollerPid");
    expect(stopBlock).toContain("--max-stale-seconds 5");
    expect(stopBlock).toContain("--stop-requested-at $stopRequestedAt");
    expect(stopBlock).toContain("--require-clean-stop");

    const negBlock = workflow.slice(negControlIdx, failedPageIdx);
    expect(negBlock).toContain("assert-clean");
    expect(negBlock).toMatch(/\$global:LASTEXITCODE\s*=\s*0/);
  });

  it("windows-installer workflow stop-poller step rejects a dead poller before writing watch.stop and passes for a live poller", async () => {
    const repoRoot = resolve(
      fileURLToPath(new URL("../../..", import.meta.url)),
    );
    const workflow = readFileSync(
      new URL(
        "../../../.github/workflows/windows-installer.yml",
        import.meta.url,
      ),
      "utf8",
    );
    const stepMatch = workflow.match(
      /- name: Stop window poller and assert no visible consoles appeared[\s\S]*?run: \|\r?\n((?: {10}.*\r?\n?)+)/,
    );
    expect(stepMatch).not.toBeNull();
    const stopStepScript = stepMatch[1].replace(/^ {10}/gm, "");
    const ps =
      spawnSync("pwsh", ["--version"], { windowsHide: true }).status === 0
        ? "pwsh"
        : "powershell.exe";
    const watchScript = fileURLToPath(
      new URL("./watch-windows.py", import.meta.url),
    );
    const base = mkdtempSync(join(tmpdir(), "mdf-poller-step-"));
    try {
      const scriptFile = join(base, "stop-poller-step.ps1");
      writeFileSync(scriptFile, stopStepScript, "utf8");

      // 1. Dead poller with fresh, clean-looking status: the workflow step must fail on the
      // pre-stop liveness check BEFORE creating watch.stop.
      const deadSmoke = join(base, "dead-smoke");
      mkdirSync(deadSmoke, { recursive: true });
      const shortLived = spawnSync(process.execPath, ["-e", ""], {
        windowsHide: true,
      });
      const deadPid = shortLived.pid;
      expect(deadPid).toBeGreaterThan(0);
      const nowIso = new Date().toISOString();
      writeFileSync(
        join(deadSmoke, "watch-status.json"),
        JSON.stringify({
          pid: deadPid,
          polls: 25,
          hits: 0,
          errors: [],
          errorCount: 0,
          lastPollAt: nowIso,
          stoppedAt: nowIso,
          stoppedCleanly: true,
        }),
        "utf8",
      );
      writeFileSync(join(deadSmoke, "window-hits.jsonl"), "", "utf8");

      const deadRun = spawnSync(
        ps,
        ["-NoProfile", "-NonInteractive", "-File", scriptFile],
        {
          cwd: repoRoot,
          env: { ...process.env, MDF_SMOKE: deadSmoke },
          encoding: "utf8",
          windowsHide: true,
        },
      );
      expect(deadRun.status).not.toBe(0);
      expect(`${deadRun.stdout}\n${deadRun.stderr}`).toMatch(
        new RegExp(
          `Window poller \\(PID ${deadPid}\\) was not running before stop was requested`,
        ),
      );
      expect(existsSync(join(deadSmoke, "watch.stop"))).toBe(false);

      // 2. Live poller: the exact same workflow step succeeds, writes watch.stop, waits for
      // clean exit, and passes assert-clean.
      const liveSmoke = join(base, "live-smoke");
      const emptyTarget = join(base, "empty-target");
      mkdirSync(liveSmoke, { recursive: true });
      mkdirSync(emptyTarget, { recursive: true });
      const liveStop = join(liveSmoke, "watch.stop");
      const liveStatus = join(liveSmoke, "watch-status.json");
      const liveHits = join(liveSmoke, "window-hits.jsonl");
      const poller = spawn(
        "python",
        [
          "-B",
          watchScript,
          "watch",
          "--target",
          emptyTarget,
          "--out",
          liveHits,
          "--stop-file",
          liveStop,
          "--status-file",
          liveStatus,
          "--interval-ms",
          "50",
        ],
        { windowsHide: true, stdio: "ignore" },
      );
      const pollerClosed = new Promise((resolve) =>
        poller.once("close", resolve),
      );
      try {
        const deadline = Date.now() + 10_000;
        let polls = 0;
        while (Date.now() < deadline && polls < 20) {
          if (existsSync(liveStatus)) {
            try {
              polls = JSON.parse(readFileSync(liveStatus, "utf8")).polls ?? 0;
            } catch {}
          }
          if (polls < 20) {
            await new Promise((r) => setTimeout(r, 50));
          }
        }
        expect(polls).toBeGreaterThanOrEqual(20);

        const liveRun = spawnSync(
          ps,
          ["-NoProfile", "-NonInteractive", "-File", scriptFile],
          {
            cwd: repoRoot,
            env: { ...process.env, MDF_SMOKE: liveSmoke },
            encoding: "utf8",
            windowsHide: true,
          },
        );
        expect(liveRun.status, `${liveRun.stdout}\n${liveRun.stderr}`).toBe(0);
        expect(existsSync(liveStop)).toBe(true);
        expect(
          JSON.parse(readFileSync(liveStatus, "utf8")).stoppedCleanly,
        ).toBe(true);
      } finally {
        poller.kill();
        await pollerClosed;
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("installer build", () => {
  it("rejects a node.exe with the wrong SHA-256 hash", () => {
    expect(() => verifyNodeBinary(Buffer.from("modified node.exe"))).toThrow(
      "Build with the official Node.js 24.24.0 Windows x64 binary",
    );
  });
  it("rejects a modified runtime at the installer entry point before staging", () => {
    const dir = mkdtempSync(join(tmpdir(), "installer-runtime-"));
    try {
      const binary = join(dir, "node.exe");
      writeFileSync(binary, "modified node.exe");
      const preload = `
        import childProcess from "node:child_process";
        import { syncBuiltinESMExports } from "node:module";
        childProcess.execFileSync = () => { throw new Error("Installer reached staging prerequisites"); };
        syncBuiltinESMExports();
        Object.defineProperty(process, "execPath", { value: ${JSON.stringify(binary)} });
      `;
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          `data:text/javascript,${encodeURIComponent(preload)}`,
          fileURLToPath(new URL("../src/build.mjs", import.meta.url)),
          "--allow-dirty",
          "--out",
          join(dir, "out"),
        ],
        { encoding: "utf8" },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        "Build with the official Node.js 24.24.0 Windows x64 binary",
      );
      expect(existsSync(join(dir, "out"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("makes a file-safe version name", () => {
    expect(versionName("agent-remake-20261110-r1-5-gabc1234")).toBe(
      "agent-remake-20261110-r1-5-gabc1234",
    );
    expect(versionName("v1 2/3\n")).toBe("v1-2-3");
    expect(versionName("", new Date("2026-11-13T00:00:00Z"))).toBe(
      "2026-11-13",
    );
  });

  it("ships the worker's fonts and refuses a folder without every language", () => {
    const all = new Set(
      ["ja", "ko", "zh"].map((lang) => join("F:/fonts", lang, "LICENSES.txt")),
    );
    const exists = (path) => all.has(path);
    expect(fontsSource({ MELLODIFAI_FONTS: "F:/fonts" }, exists)).toBe(
      "F:/fonts",
    );
    expect(fontsSource({ MELLODIFAI_ROOT: "F:/" }, exists)).toBe(
      join("F:/", "fonts"),
    );
    all.delete(join("F:/fonts", "zh", "LICENSES.txt"));
    expect(() => fontsSource({ MELLODIFAI_FONTS: "F:/fonts" }, exists)).toThrow(
      /Fonts missing/,
    );
  });

  it("prefers MAKENSIS, then the electron-builder cache", () => {
    const files = new Set([
      "X:\\nsis\\makensis.exe",
      "L:\\electron-builder\\Cache\\nsis",
      "L:\\electron-builder\\Cache\\nsis\\nsis-3.0.4.1",
      "L:\\electron-builder\\Cache\\nsis\\nsis-3.0.4.1\\Bin\\makensis.exe",
    ]);
    const exists = (path) => files.has(path);
    const list = () => ["nsis-3.0.4.1", "nsis-resources-3.4.1"];
    expect(
      findMakensis({ MAKENSIS: "X:\\nsis\\makensis.exe" }, exists, list),
    ).toBe("X:\\nsis\\makensis.exe");
    expect(findMakensis({ LOCALAPPDATA: "L:" }, exists, list)).toBe(
      "L:\\electron-builder\\Cache\\nsis\\nsis-3.0.4.1\\Bin\\makensis.exe",
    );
  });

  it("points Start menu, Desktop and Startup shortcuts at the GUI launcher and cleans cleared links on update", () => {
    const script = readFileSync(
      new URL("../installer.nsi", import.meta.url),
      "utf8",
    );
    expect(script).toContain("!define LAUNCHER '\"$INSTDIR\\MellodifAI.exe\"'");
    expect(script).toContain(`File "\${STAGE}\\MellodifAI.exe"`);
    expect(script).toContain('Delete "$INSTDIR\\MellodifAI.exe"');
    expect(script).toContain('"$INSTDIR\\app\\apps\\windows\\src\\run.mjs"');
    expect(script).toContain("RequestExecutionLevel user");
    // N2: explicitly assert every launch/stop/autostart shortcut target (including Desktop).
    expect(script).toMatch(
      /CreateShortcut "\$SMPROGRAMS\\\$\{APP\}\\MellodifAI\.lnk" \$\{LAUNCHER\} 'start'/,
    );
    expect(script).toMatch(
      /CreateShortcut "\$SMPROGRAMS\\\$\{APP\}\\Ferma MellodifAI\.lnk" \$\{LAUNCHER\} 'stop'/,
    );
    expect(script).toMatch(
      /CreateShortcut "\$DESKTOP\\\$3" \$\{LAUNCHER\} 'start'/,
    );
    expect(script).toMatch(
      /CreateShortcut "\$SMSTARTUP\\\$3" \$\{LAUNCHER\} 'autostart'/,
    );
    expect(script).not.toMatch(
      /CreateShortcut[^\r\n]*\$\{NODE\} '\$\{RUN\} (?:start|stop|autostart)'/,
    );
    expect(script).not.toContain("SW_SHOWMINIMIZED");
    expect(script).toMatch(/Salva un backup\.lnk" \x24\{LAUNCHER\} 'backup'/);
    for (const command of ["restore", "status"])
      expect(script).toContain(`'\${RUN} ${command}'`);
    // M2: clearing Desktop or Startup on an update removes any recorded legacy link.
    expect(script).toContain('!include "Sections.nsh"');
    expect(script).toMatch(
      /\$\{IfNot\} \$\{SectionIsSelected\} \$\{SecDesktop\}[\s\S]*?Delete "\$DESKTOP\\\$3"[\s\S]*?DeleteRegValue HKCU "\$\{APP_KEY\}" "DesktopLink"/,
    );
    expect(script).toMatch(
      /\$\{IfNot\} \$\{SectionIsSelected\} \$\{SecAutostart\}[\s\S]*?Delete "\$SMSTARTUP\\\$3"[\s\S]*?DeleteRegValue HKCU "\$\{APP_KEY\}" "StartupLink"/,
    );
    // Data is removed only when the owner explicitly selects delete on the Italian page.
    expect(script).toContain("UninstPage custom un.DataPage un.DataLeave");
    expect(script).not.toContain("MB_YESNO");
    // Setup runs inside the installer with no separate console window, and same-named links survive.
    expect(script).not.toMatch(/^\s*ExecWait\b/m);
    expect(script).toMatch(
      /\$\{If\} \$\{Silent\}\s+nsExec::ExecToLog[^\n]*--unattended/,
    );
    expect(script).toContain('StrCpy $3 "MellodifAI app.lnk"');
    // Every nsExec::ExecToLog call has a bounded timeout (install x3, update stop, uninstall stop, remove-data).
    const calls = script.match(/nsExec::ExecToLog[^\r\n]*/g) ?? [];
    expect(calls.length).toBe(6);
    for (const call of calls) expect(call).toContain("/TIMEOUT=");
    expect(script).not.toContain('Delete "$DESKTOP\\MellodifAI.lnk"');
  });
});
