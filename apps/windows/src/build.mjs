// Builds MellodifAI-Setup-<version>.exe from the committed HEAD (docs/windows-app.md).
// Usage: node apps/windows/src/build.mjs [--out <dir>] [--allow-dirty]
// Needs makensis (NSIS 3, MAKENSIS or the electron-builder cache), git and Windows tar.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTagSnapshot } from "../../web/scripts/site-study/changelog-data.mjs";
import { pngToIco } from "./icon.mjs";
import { buildLauncher, findVs2022 } from "./launcher.mjs";
import { wizardBitmap } from "./wizard.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..");

export function versionName(describe, date = new Date()) {
  const clean = describe.trim().replaceAll(/[^0-9A-Za-z._-]/g, "-");
  return clean || date.toISOString().slice(0, 10);
}

export const FONT_LANGS = ["ja", "ko", "zh"];

/**
 * The worker's lyric fonts (OFL, not in git), resolved as the worker does: MELLODIFAI_FONTS,
 * else <MELLODIFAI_ROOT>\fonts. The installer ships them in app\fonts, so the build refuses a
 * folder without every language and its licence file.
 */
export function fontsSource(env = process.env, exists = existsSync) {
  const dir =
    env.MELLODIFAI_FONTS ??
    join(env.MELLODIFAI_ROOT ?? "E:/mellodifai", "fonts");
  for (const lang of FONT_LANGS)
    if (!exists(join(dir, lang, "LICENSES.txt")))
      throw new Error(
        `Fonts missing: ${join(dir, lang, "LICENSES.txt")} (set MELLODIFAI_FONTS)`,
      );
  return dir;
}

/** NSIS 3 from MAKENSIS, the PATH, or the electron-builder caches already on this PC. */
export function findMakensis(
  env = process.env,
  exists = existsSync,
  list = readdirSync,
) {
  if (env.MAKENSIS && exists(env.MAKENSIS)) return env.MAKENSIS;
  const roots = [
    env.LOCALAPPDATA &&
      join(env.LOCALAPPDATA, "electron-builder", "Cache", "nsis"),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, "electron-builder", "Cache"),
    "G:\\caches\\electron-builder",
  ].filter(Boolean);
  for (const root of roots) {
    if (!exists(root)) continue;
    for (const entry of list(root)) {
      if (!entry.startsWith("nsis-3")) continue;
      const direct = join(root, entry, "Bin", "makensis.exe");
      if (exists(direct)) return direct;
      // electron-builder unpacks into <version>\<version>-<suffix>\Bin.
      let subs = [];
      try {
        subs = list(join(root, entry));
      } catch {}
      for (const sub of subs) {
        const nested = join(root, entry, sub, "Bin", "makensis.exe");
        if (exists(nested)) return nested;
      }
    }
  }
  const where = spawnSync("where", ["makensis"], { encoding: "utf8" });
  const found = where.stdout?.split(/\r?\n/).find(Boolean);
  if (found) return found;
  throw new Error("makensis not found: install NSIS 3 or set MAKENSIS");
}

/** The pnpm package the repo pins, found next to the pnpm on PATH. */
export function findPnpm(pinned) {
  const where = spawnSync("where", ["pnpm.cmd"], { encoding: "utf8" });
  const candidates = [
    process.env.PNPM_PACKAGE,
    ...(where.stdout ?? "")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((shim) => join(dirname(shim), "node_modules", "pnpm")),
  ].filter(Boolean);
  for (const dir of candidates) {
    const manifest = join(dir, "package.json");
    if (!existsSync(manifest)) continue;
    const { version } = JSON.parse(readFileSync(manifest, "utf8"));
    if (version === pinned && existsSync(join(dir, "bin", "pnpm.cjs")))
      return dir;
  }
  throw new Error(`pnpm ${pinned} package not found; set PNPM_PACKAGE`);
}

function git(...args) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
}

export function verifyNodeBinary(nodeBinary) {
  // nodejs.org/dist/v24.24.0/SHASUMS256.txt, win-x64/node.exe
  if (
    createHash("sha256").update(nodeBinary).digest("hex") !==
    "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e"
  )
    throw new Error(
      "Build with the official Node.js 24.24.0 Windows x64 binary",
    );
}

function main(argv) {
  const at = argv.indexOf("--out");
  const out = resolve(
    at >= 0 && argv[at + 1]
      ? argv[at + 1]
      : join(process.env.MELLODIFAI_ROOT ?? "E:/mellodifai", "dist", "windows"),
  );
  if (/^[cC]:/.test(out)) throw new Error("Build output must stay off C:");
  if (git("status", "--porcelain") && !argv.includes("--allow-dirty"))
    throw new Error("Commit first: the installer is built from HEAD");
  const fonts = fontsSource();
  const version = versionName(git("describe", "--tags", "--always", "--dirty"));
  const stage = join(out, `stage-${version}`);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(join(stage, "app"), { recursive: true });

  console.log(`Staging ${version} in ${stage}`);
  const tar = join(out, `app-${version}.tar`);
  execFileSync("git", ["archive", "--format=tar", "-o", tar, "HEAD"], {
    cwd: repo,
  });
  // Windows' own bsdtar: a GNU tar from Git Bash reads "E:" as a remote host.
  const windowsTar = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "tar.exe",
  );
  execFileSync(windowsTar, ["-xf", tar, "-C", join(stage, "app")]);
  rmSync(tar);
  writeFileSync(join(stage, "app", "VERSION"), `${version}\n`);
  writeTagSnapshot({
    repoRoot: repo,
    outPath: join(stage, "app", "content", "changelog", "tags.json"),
  });
  for (const lang of FONT_LANGS)
    cpSync(join(fonts, lang), join(stage, "app", "fonts", lang), {
      recursive: true,
    });

  mkdirSync(join(stage, "node"), { recursive: true });
  // Use Microsoft's x64 release CRT from Visual Studio 2022 REDIST, never System32.
  const folders = findVs2022();
  const crtVersion = readFileSync(
    join(folders, "VC/Auxiliary/Build/Microsoft.VCRedistVersion.default.txt"),
    "utf8",
  ).trim();
  const crt = join(
    folders,
    "VC/Redist/MSVC",
    crtVersion,
    "x64/Microsoft.VC143.CRT",
  );
  for (const dll of ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"])
    cpSync(join(crt, dll), join(stage, "node", dll));
  const nodeBinary = readFileSync(process.execPath);
  verifyNodeBinary(nodeBinary);
  writeFileSync(join(stage, "node", "node.exe"), nodeBinary);
  const { packageManager } = JSON.parse(
    readFileSync(join(repo, "package.json"), "utf8"),
  );
  const pinned = packageManager.replace(/^pnpm@/, "");
  cpSync(findPnpm(pinned), join(stage, "pnpm"), { recursive: true });
  writeFileSync(
    join(stage, "THIRD-PARTY.txt"),
    [
      "MellodifAI bundles these programs, unchanged:",
      `- Node.js ${process.version} (node\\node.exe), MIT licence: https://github.com/nodejs/node/blob/${process.version}/LICENSE`,
      "- Microsoft Visual C++ x64 release runtime (node folder), distributed unmodified under the Visual Studio license: https://learn.microsoft.com/visualstudio/releases/2022/redistribution",
      `- pnpm ${pinned} (pnpm\\), MIT licence: pnpm\\LICENSE`,
      "- Japanese, Korean and Chinese lyric fonts (app\\fonts), subsets of Google Fonts, SIL Open Font License 1.1: app\\fonts\\<language>\\LICENSES.txt and OFL-*.txt",
      "Media downloads: versions, SHA-256, source URLs and licences are recorded in app/ops/lib/native/manifest.json. Upstream notices are kept beside each tool under data/cache/native.",
      "The app's own dependencies are installed from the npm registry at setup; their licences are in app\\node_modules.",
      "",
    ].join("\r\n"),
  );
  writeFileSync(
    join(stage, "mellodifai.ico"),
    pngToIco(readFileSync(join(repo, "apps", "web", "app", "icon.png"))),
  );
  buildLauncher(join(stage, "MellodifAI.exe"), {
    iconPath: join(stage, "mellodifai.ico"),
    vsFolder: folders,
    tempBase: out,
  });

  writeFileSync(
    join(stage, "wizard.bmp"),
    wizardBitmap(readFileSync(join(repo, "apps/web/app/icon.png"))),
  );
  const { installedKiB, reserveKiB } = JSON.parse(
    readFileSync(join(repo, "ops/lib/native/desktop-space.json"), "utf8"),
  );
  // NSIS already counts the bundled files. Add only the space setup consumes afterwards.
  const bundledKiB = readdirSync(stage, {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name !== "wizard.bmp")
    .reduce(
      (sum, entry) =>
        sum +
        Math.ceil(statSync(join(entry.parentPath, entry.name)).size / 1024),
      0,
    );

  mkdirSync(out, { recursive: true });
  const outfile = join(out, `MellodifAI-Setup-${version}.exe`);
  const makensis = findMakensis();
  console.log(`makensis: ${makensis}`);
  const built = spawnSync(
    makensis,
    [
      "/V2",
      "/INPUTCHARSET",
      "UTF8",
      `/DADDITIONAL_KIB=${Math.max(0, installedKiB - bundledKiB)}`,
      `/DINSTALLED_KIB=${installedKiB}`,
      `/DREQUIRED_GB=${(Math.ceil(((installedKiB + reserveKiB) / 1024 ** 2) * 10) / 10).toLocaleString("it-IT")}`,
      `/DRESERVE_KIB=${reserveKiB}`,
      `/DREQUIRED_KIB=${installedKiB + reserveKiB}`,
      `/DVERSION=${version}`,
      `/DSTAGE=${stage}`,
      `/DOUTFILE=${outfile}`,
      join(repo, "apps", "windows", "installer.nsi"),
    ],
    { stdio: "inherit" },
  );
  if (built.status !== 0) throw new Error(`makensis failed (${built.status})`);
  // electron-builder 26 taught us: count the icon groups NSIS really kept.
  const icons = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Add-Type -Namespace W -Name I -MemberDefinition '[DllImport("shell32.dll", CharSet=CharSet.Unicode)] public static extern uint ExtractIconEx(string f, int i, System.IntPtr[] l, System.IntPtr[] s, uint n);'; [W.I]::ExtractIconEx('${outfile.replaceAll("'", "''")}', -1, $null, $null, 0)`,
    ],
    { encoding: "utf8" },
  );
  const groups = Number(icons.stdout.trim());
  if (!(groups > 0))
    throw new Error(`Installer has no icon groups (${icons.stdout.trim()})`);
  rmSync(stage, { recursive: true, force: true });
  const size = (statSync(outfile).size / 1024 / 1024).toFixed(1);
  console.log(`Built ${outfile} (${size} MB, ${groups} icon group(s))`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
