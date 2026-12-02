// Compiles the GUI-subsystem launcher (MellodifAI.exe) with MSVC (/MT static CRT).
import { execFileSync, spawnSync } from "node:child_process";
import {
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

/**
 * Builds the GUI-subsystem launcher exe at `outExe`. Optionally embeds `iconPath`
 * (.ico) as the primary application icon resource.
 */
export function buildLauncher(
  outExe,
  { iconPath, vsFolder = findMsvc(), tempBase = tmpdir() } = {},
) {
  const vcvars = join(vsFolder, "VC", "Auxiliary", "Build", "vcvars64.bat");
  if (!existsSync(vcvars)) {
    throw new Error(`vcvars64.bat not found at ${vcvars}`);
  }
  mkdirSync(dirname(resolve(outExe)), { recursive: true });
  mkdirSync(tempBase, { recursive: true });
  const work = mkdtempSync(join(tempBase, "mdf-launcher-"));
  try {
    const absOut = resolve(outExe);
    const steps = [`call "${vcvars}" >nul`];
    let resArg = "";
    if (iconPath) {
      const rcPath = join(work, "launcher.rc");
      const resPath = join(work, "launcher.res");
      const escaped = resolve(iconPath).replaceAll("\\", "\\\\");
      writeFileSync(rcPath, `1 ICON "${escaped}"\r\n`, "utf8");
      steps.push(`rc /nologo /fo "${resPath}" "${rcPath}"`);
      resArg = ` "${resPath}"`;
    }
    steps.push(
      `cl /nologo /O2 /W4 /WX /MT /utf-8 /DUNICODE /D_UNICODE "${LAUNCHER_SOURCE}"${resArg} /Fe:"${absOut}" /link /SUBSYSTEM:WINDOWS /ENTRY:wWinMainCRTStartup user32.lib gdi32.lib shell32.lib`,
    );
    const batPath = join(work, "build.cmd");
    writeFileSync(
      batPath,
      `@echo off\r\n${steps.map((line) => `${line} || exit /b 1`).join("\r\n")}\r\n`,
      "utf8",
    );
    const built = spawnSync("cmd.exe", ["/d", "/c", batPath], {
      cwd: work,
      encoding: "utf8",
      windowsHide: true,
    });
    if (built.status !== 0) {
      throw new Error(
        `Launcher build failed (${built.status}):\n${built.stdout}\n${built.stderr}`,
      );
    }
    const subsystem = peSubsystem(readFileSync(absOut));
    if (subsystem !== IMAGE_SUBSYSTEM_WINDOWS_GUI) {
      throw new Error(
        `Expected GUI subsystem (${IMAGE_SUBSYSTEM_WINDOWS_GUI}), got ${subsystem}`,
      );
    }
    return absOut;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
