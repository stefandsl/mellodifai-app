// Checks the folder the installer is about to use, before it writes anything there.
// Plain Node, no packages: the installer runs it from its temp folder with the bundled node.
// Usage: node folder.mjs <folder> <required KiB> [UTF-16LE result file for NSIS].
import {
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The production MellodifAI root on the owner's PC (MELLODIFAI_ROOT of the live site). */
export const PRODUCTION_ROOTS = ["E:\\mellodifai"];

/** Files only an install of this app (or the data it left behind) has. */
export const MARKERS = [
  join("app", "apps", "windows", "src", "run.mjs"),
  join("data", "config", "owner.json"),
];

const key = (path) =>
  resolve(path)
    .replace(/[\\/]+$/u, "")
    .toLowerCase();

/** The folder with every junction and symbolic link resolved, also when it does not exist
 * yet (its deepest existing parent is resolved and the rest appended). */
export function realFolder(dir, realpath = realpathSync.native) {
  let head = resolve(dir);
  const rest = [];
  for (;;) {
    try {
      return join(realpath(head), ...rest.reverse());
    } catch {
      const up = dirname(head);
      if (up === head) return resolve(dir);
      rest.push(head.slice(up.length).replace(/^[\\/]/u, ""));
      head = up;
    }
  }
}

// Links may point outside the installation or to another volume.
function installedBytes(dir, limit) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return 0;
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return 0;
  let bytes = 0;
  for (const name of readdirSync(dir)) {
    bytes += installedBytes(join(dir, name), limit - bytes);
    if (bytes >= limit) break;
  }
  return bytes;
}

/** Why the installer must not use `dir`, or null when it may. */
export function folderProblem(
  dir,
  {
    productionRoots = PRODUCTION_ROOTS,
    requiredBytes = 0,
    reserveBytes = 0,
    free = (path) => {
      const stats = statfsSync(path);
      return stats.bavail * stats.bsize;
    },
    realpath = realpathSync.native,
  } = {},
) {
  const real = realFolder(dir, realpath);
  if (resolve(real, "..") === resolve(real))
    return "Scegli una cartella, non la radice del disco.";
  for (const root of productionRoots) {
    const prod = key(realFolder(root, realpath));
    const here = key(real);
    // The production root itself, a folder that holds it, or any folder inside it.
    if (
      here === prod ||
      prod.startsWith(`${here}\\`) ||
      here.startsWith(`${prod}\\`)
    )
      return `${real} è (o contiene, o sta dentro) la cartella del MellodifAI in produzione: scegli un'altra cartella, per esempio E:\\MellodifAI-App.`;
  }
  if (existsSync(real)) {
    const entries = readdirSync(real);
    if (entries.length && !MARKERS.some((file) => existsSync(join(real, file))))
      return `${real} contiene già altri file: scegli una cartella vuota o nuova, per esempio E:\\MellodifAI-App.`;
  }
  if (requiredBytes) {
    let existing = real;
    while (!existsSync(existing) && dirname(existing) !== existing)
      existing = dirname(existing);
    if (existsSync(join(real, MARKERS[1]))) {
      for (const part of ["app", "data", "node", "pnpm"]) {
        if (requiredBytes <= reserveBytes) break;
        requiredBytes = Math.max(
          reserveBytes,
          requiredBytes -
            installedBytes(join(real, part), requiredBytes - reserveBytes),
        );
      }
    }
    if (free(existing) < requiredBytes)
      return `Spazio insufficiente su ${parse(real).root}: servono ${(Math.ceil((requiredBytes / 1024 ** 3) * 10) / 10).toLocaleString("it-IT")} GB liberi.`;
  }
  return null;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const problem = folderProblem(process.argv[2] ?? "", {
    requiredBytes: Number(process.argv[3]) * 1024,
    reserveBytes: Number(process.argv[5] ?? 0) * 1024,
  });
  if (problem) {
    if (process.argv[4]) writeFileSync(process.argv[4], problem, "utf16le");
    else console.log(problem);
    process.exitCode = 2;
  }
}
