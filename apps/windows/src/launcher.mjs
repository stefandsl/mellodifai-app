// Compiles the GUI-subsystem launcher (MellodifAI.exe) with MSVC (/MT static CRT).
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const LAUNCHER_SOURCE = join(here, "launcher.c");
export const IMAGE_SUBSYSTEM_WINDOWS_GUI = 2;

function vswherePath(env) {
  return join(
    env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft Visual Studio",
    "Installer",
    "vswhere.exe",
  );
}

/** Returns the Visual Studio 2022 installation folder containing x64 VC tools (for the licensed VC143 release CRT). */
export function findVs2022(env = process.env, exec = execFileSync) {
  const folder = exec(
    vswherePath(env),
    [
      "-latest",
      "-products",
      "*",
      "-version",
      "[17.0,18.0)",
      "-requires",
      "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
      "-property",
      "installationPath",
    ],
    { encoding: "utf8", windowsHide: true },
  ).trim();
  if (!folder) {
    throw new Error(
      "The installer build requires Visual Studio 2022 with x64 VC tools.",
    );
  }
  return folder;
}

/**
 * Returns any Visual Studio or Build Tools installation folder with x64 VC tools
 * (any major version, since the launcher links statically with /MT).
 */
export function findMsvc(
  env = process.env,
  exec = execFileSync,
  exists = existsSync,
) {
  const vswhere = vswherePath(env);
  const queries = [
    [
      "-products",
      "*",
      "-requires",
      "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
      "-sort",
      "-property",
      "installationPath",
    ],
    [
      "-products",
      "*",
      "-prerelease",
      "-requires",
      "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
      "-sort",
      "-property",
      "installationPath",
    ],
  ];
  for (const args of queries) {
    let raw = "";
    try {
      raw = exec(vswhere, args, { encoding: "utf8", windowsHide: true });
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/)) {
      const candidate = line.trim();
      if (
        candidate &&
        exists(join(candidate, "VC", "Auxiliary", "Build", "vcvars64.bat"))
      ) {
        return candidate;
      }
    }
  }
  if (
    env.VSINSTALLDIR &&
    exists(join(env.VSINSTALLDIR, "VC", "Auxiliary", "Build", "vcvars64.bat"))
  ) {
    return env.VSINSTALLDIR;
  }
  throw new Error(
    "The launcher build requires Visual Studio or Build Tools with x64 VC tools.",
  );
}

/** Reads the PE OptionalHeader.Subsystem value from an executable buffer. */
export function peSubsystem(buffer) {
  if (buffer.length < 64 || buffer.toString("ascii", 0, 2) !== "MZ") {
    throw new Error("Invalid PE header (missing MZ)");
  }
  const nt = buffer.readUInt32LE(60);
  if (buffer.toString("ascii", nt, nt + 4) !== "PE\0\0") {
    throw new Error("Invalid PE header (missing PE signature)");
  }
  const optional = nt + 24;
  return buffer.readUInt16LE(optional + 68);
}

/** Captures the MSVC x64 toolchain environment from vcvars64.bat using UTF-16LE output. */
export function loadMsvcEnv(vsFolder, env = process.env) {
  const vcvars = join(vsFolder, "VC", "Auxiliary", "Build", "vcvars64.bat");
  if (!existsSync(vcvars)) {
    throw new Error(`vcvars64.bat not found at ${vcvars}`);
  }
  const captured = spawnSync(
    "cmd.exe",
    ["/u", "/d", "/s", "/c", '"call "%MDF_VCVARS%" >nul && set"'],
    {
      cwd: dirname(vcvars),
      env: { ...env, MDF_VCVARS: vcvars },
      windowsHide: true,
      windowsVerbatimArguments: true,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (captured.status !== 0) {
    throw new Error(
      `vcvars64.bat failed (${captured.status}):\n${captured.error?.message ?? ""}\n${captured.stdout?.toString("utf16le") ?? ""}\n${captured.stderr?.toString("utf8") ?? ""}`,
    );
  }
  const msvcEnv = {};
  for (const line of captured.stdout.toString("utf16le").split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq > 0) msvcEnv[line.slice(0, eq)] = line.slice(eq + 1);
  }
  delete msvcEnv.MDF_VCVARS;
  return msvcEnv;
}

/**
 * Builds the GUI-subsystem launcher exe at `outExe`. Optionally embeds `iconPath`
 * (.ico) as the primary application icon resource.
 *
 * All build inputs are staged as plain ASCII filenames in the temp working folder and
 * rc.exe / cl.exe are invoked directly (never via a cmd.exe batch file), so paths with
 * non-ASCII characters, `%`, `&`, or spaces never trigger cmd parsing or D8038 errors.
 */
export function buildLauncher(
  outExe,
  {
    iconPath,
    vsFolder = findMsvc(),
    tempBase = tmpdir(),
    sourcePath = LAUNCHER_SOURCE,
  } = {},
) {
  const msvcEnv = loadMsvcEnv(vsFolder);
  const absOut = resolve(outExe);
  mkdirSync(dirname(absOut), { recursive: true });
  mkdirSync(tempBase, { recursive: true });
  const work = mkdtempSync(join(tempBase, "mdf-launcher-"));
  try {
    copyFileSync(resolve(sourcePath), join(work, "launcher.c"));
    const clArgs = [
      "/nologo",
      "/O2",
      "/W4",
      "/WX",
      "/MT",
      "/utf-8",
      "/DUNICODE",
      "/D_UNICODE",
      "launcher.c",
    ];
    if (iconPath) {
      copyFileSync(resolve(iconPath), join(work, "launcher.ico"));
      writeFileSync(
        join(work, "launcher.rc"),
        '1 ICON "launcher.ico"\r\n',
        "utf8",
      );
      const rc = spawnSync(
        "rc.exe",
        ["/nologo", "/fo", "launcher.res", "launcher.rc"],
        {
          cwd: work,
          env: msvcEnv,
          encoding: "utf8",
          windowsHide: true,
        },
      );
      if (rc.status !== 0) {
        throw new Error(
          `Resource compilation failed (${rc.status}):\n${rc.error?.message ?? ""}\n${rc.stdout ?? ""}\n${rc.stderr ?? ""}`,
        );
      }
      clArgs.push("launcher.res");
    }
    clArgs.push(
      "/Fe:launcher.exe",
      "/link",
      "/SUBSYSTEM:WINDOWS",
      "/ENTRY:wWinMainCRTStartup",
      "user32.lib",
      "gdi32.lib",
      "shell32.lib",
      "advapi32.lib",
      "bcrypt.lib",
    );
    const built = spawnSync("cl.exe", clArgs, {
      cwd: work,
      env: msvcEnv,
      encoding: "utf8",
      windowsHide: true,
    });
    if (built.status !== 0) {
      throw new Error(
        `Launcher build failed (${built.status}):\n${built.error?.message ?? ""}\n${built.stdout ?? ""}\n${built.stderr ?? ""}`,
      );
    }
    const stagedExe = join(work, "launcher.exe");
    const subsystem = peSubsystem(readFileSync(stagedExe));
    if (subsystem !== IMAGE_SUBSYSTEM_WINDOWS_GUI) {
      throw new Error(
        `Expected GUI subsystem (${IMAGE_SUBSYSTEM_WINDOWS_GUI}), got ${subsystem}`,
      );
    }
    copyFileSync(stagedExe, absOut);
    return absOut;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
