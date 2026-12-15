import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runtimeRoot } from "./lib/runtime.js";

type Finding = { path: string; reason: "name" | "jwk" };
const skipped = new Set(["node_modules", ".git", ".next", ".turbo"]);

function privateJwk(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  if ("kty" in value && "d" in value) return true;
  return Object.values(value).some(privateJwk);
}

export async function findKeyMaterial(
  roots: string[],
  warn: (message: string) => void = console.warn,
  requireRootTargets = false,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const visited = new Set<string>();
  async function visit(path: string, isRoot = false): Promise<void> {
    const name = basename(path).toLowerCase();
    if (
      skipped.has(name) ||
      (name === "worktrees" &&
        basename(dirname(path)).toLowerCase() === ".claude")
    ) {
      if (isRoot) {
        if (requireRootTargets) await stat(path);
        else await lstat(path);
      }
      return;
    }
    const entry = await lstat(path);
    let info = entry;
    let canonical: string | undefined;
    if (entry.isSymbolicLink()) {
      try {
        info = await stat(path);
        canonical = await realpath(path);
      } catch (error) {
        if (
          (isRoot && requireRootTargets) ||
          (error as NodeJS.ErrnoException).code !== "ENOENT"
        )
          throw error;
        const printablePath = path.replace(
          /\p{Cc}/gu,
          (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
        );
        warn(`warning: skipping dangling link: ${printablePath}`);
        return;
      }
    }
    // Names belong to directory entries, not canonical targets. Check every
    // file alias before deduplicating JSON reads or traversing directory cycles.
    if (info.isFile() && /^(signing_keys.*|.*jwks.*)\.json$/i.test(name)) {
      findings.push({ path, reason: "name" });
      return;
    }
    if (!info.isDirectory() && !(info.isFile() && name.endsWith(".json")))
      return;
    canonical ??= await realpath(path);
    if (visited.has(canonical)) return;
    visited.add(canonical);
    if (info.isDirectory()) {
      for (const child of (await readdir(path)).sort())
        await visit(join(path, child));
    } else {
      const contents = await readFile(path, "utf8");
      let value: unknown;
      try {
        value = JSON.parse(contents.replace(/^\uFEFF/, ""));
      } catch {
        return;
      }
      if (privateJwk(value)) findings.push({ path, reason: "jwk" });
    }
  }
  for (const root of roots) await visit(resolve(root), true);
  return findings;
}

async function scan(
  args: string[],
  repo: string,
  runtime: string,
  report: (message: string) => void,
): Promise<Finding[]> {
  const roots: string[] = [];
  for (let i = 0; i < args.length; i += 2) {
    const root = args[i + 1];
    if (args[i] !== "--root" || !root || root.startsWith("--")) {
      throw new Error("Usage: tsx check-no-keys.ts [--root <dir>]...");
    }
    roots.push(root);
  }
  if (roots.length === 0) {
    roots.push(repo);
    const stacks = join(runtime, "stacks");
    try {
      await lstat(stacks);
      roots.push(stacks);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return findKeyMaterial(roots, report, args.length > 0);
}

export async function checkNoKeys(
  args: string[],
  repo = fileURLToPath(new URL("../", import.meta.url)),
  runtime = runtimeRoot(),
  report: (message: string) => void = console.error,
): Promise<number> {
  try {
    const findings = await scan(args, repo, runtime, report);
    for (const finding of findings)
      report(`${finding.reason}: ${finding.path}`);
    return findings.length ? 1 : 0;
  } catch {
    // Filesystem and parse errors must never expose file contents or credentials.
    report("check-no-keys failed: check arguments and scan-root access");
    return 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = await checkNoKeys(process.argv.slice(2));
}
