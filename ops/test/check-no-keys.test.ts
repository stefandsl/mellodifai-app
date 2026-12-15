import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkNoKeys, findKeyMaterial } from "../check-no-keys.js";
import { realRunner } from "../lib/run.js";
import { testTempBase } from "./temp-base.js";

const canonicalAliases = vi.hoisted(() => new Map<string, string>());
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    lstat: vi.fn(original.lstat),
    stat: vi.fn(original.stat),
    realpath: (path: string) =>
      original.realpath(canonicalAliases.get(path) ?? path),
  };
});

let root: string;
beforeEach(async () => {
  const base = testTempBase();
  await mkdir(base, { recursive: true });
  root = await mkdtemp(join(base, "ops-test-"));
});
afterEach(async () => {
  canonicalAliases.clear();
  if (root) await rm(root, { recursive: true, force: true });
});

async function fileAlias(target: string, alias: string) {
  try {
    await symlink(target, alias, "file");
  } catch (error) {
    if (
      process.platform !== "win32" ||
      (error as NodeJS.ErrnoException).code !== "EPERM"
    )
      throw error;
    // Windows may deny file symlinks without Developer Mode. Preserve real file
    // reads via a hard link and emulate only the symlink's canonical path.
    await link(target, alias);
    canonicalAliases.set(alias, target);
  }
}
async function fixture(path: string, content = "{}") {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

it("flags signing key and jwks file names", async () => {
  await fixture("a/signing_keys.json");
  await fixture("b/my-jwks.json");
  expect((await findKeyMaterial([root])).map((f) => f.reason)).toEqual([
    "name",
    "name",
  ]);
});

it("flags a private JWK by kty plus d, not a bare d", async () => {
  const path = await fixture("c.json", '{"kty":"EC","d":"x"}');
  await fixture("d.json", '{"d":"x"}');
  await fixture("public.json", '{"kty":"EC","x":"public"}');
  await fixture("invalid.json", "not JSON");
  expect(await findKeyMaterial([root])).toEqual([{ path, reason: "jwk" }]);
});

it("finds private JWKs nested in objects and arrays", async () => {
  const path = await fixture("nested.json", '{"keys":[{"kty":"RSA","d":"x"}]}');
  await fixture("separate.json", '{"kty":"EC","child":{"d":"x"}}');
  expect(await findKeyMaterial([root])).toEqual([{ path, reason: "jwk" }]);
});

it("scans ignored folders but skips node_modules, .git, .next, .turbo and .claude/worktrees", async () => {
  await fixture(".gitignore", "ignored/\n");
  const path = await fixture("ignored/signing_keys-test.json");
  for (const dir of [
    "node_modules",
    ".git",
    ".next",
    ".turbo",
    ".claude/worktrees",
  ]) {
    await fixture(`${dir}/nested/jwks.json`);
  }
  expect(await findKeyMaterial([root])).toEqual([{ path, reason: "name" }]);
});

it("scans <runtime root>/stacks when given as a root (round-5 Major 1)", async () => {
  const path = await fixture("stacks/prod/leaked.json", '{"kty":"EC","d":"x"}');
  expect(await findKeyMaterial([join(root, "stacks")])).toEqual([
    { path, reason: "jwk" },
  ]);
});

async function cli(args: string[]) {
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  const errors: string[] = [];
  const code = await checkNoKeys(args, repo, root, (line) => errors.push(line));
  return { code, stderr: errors.join("\n") };
}

it("CLI lists paths without contents and accepts repeated roots", async () => {
  const path = await fixture(
    "a/private.json",
    '{"kty":"EC","d":"never-print-this"}',
  );
  await fixture("b/ordinary.json");
  const result = await realRunner(
    process.execPath,
    [
      "--import",
      "tsx",
      "check-no-keys.ts",
      "--root",
      join(root, "a"),
      "--root",
      join(root, "b"),
    ],
    { cwd: join(import.meta.dirname, ".."), env: { MELLODIFAI_ROOT: root } },
  );
  expect(result.code).toBe(1);
  expect(result.stderr).toContain(path);
  expect(result.stderr + result.stdout).not.toContain("never-print-this");
  expect((await cli(["--root", join(root, "b")])).code).toBe(0);
});

it("CLI defaults to the repo and runtime stacks, and allows absent stacks", async () => {
  expect((await cli([])).code).toBe(0);
  const repoKey = await fixture("repo/private-jwks.json");
  const path = await fixture("stacks/dev/signing_keys.json");
  const result = await cli([]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain(repoKey);
  expect(result.stderr).toContain(path);
});

it("CLI fails closed on invalid arguments and missing explicit roots", async () => {
  expect((await cli(["--root"])).code).toBe(1);
  expect((await cli(["--unknown", root])).code).toBe(1);
  expect((await cli(["--root", join(root, "missing")])).code).toBe(1);
});

it("warns for a dangling default stacks root", async () => {
  const stacks = join(root, "stacks");
  await symlink(join(root, "missing"), stacks, "junction");
  expect(await cli([])).toEqual({
    code: 0,
    stderr: `warning: skipping dangling link: ${stacks}`,
  });
});

it("scans linked directory roots and terminates directory cycles", async () => {
  await fixture("target/private.json", '{"kty":"EC","d":"x"}');
  const linkedRoot = join(root, "stacks");
  await symlink(join(root, "target"), linkedRoot, "junction");
  await symlink(join(root, "target"), join(root, "target/loop"), "junction");
  expect(await findKeyMaterial([linkedRoot])).toEqual([
    { path: join(linkedRoot, "private.json"), reason: "jwk" },
  ]);
  const result = await cli([]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain(join(linkedRoot, "private.json"));
});

it("checks prohibited link filenames even after scanning the target", async () => {
  const target = await fixture("a.json");
  const link = join(root, "jwks.json");
  await fileAlias(target, link);
  expect(await findKeyMaterial([root])).toEqual([
    { path: link, reason: "name" },
  ]);
});

it("inspects JSON aliases even when a non-JSON target was visited first", async () => {
  const target = await fixture("a.txt", '{"kty":"EC","d":"x"}');
  const link = join(root, "private.json");
  await fileAlias(target, link);
  expect(await findKeyMaterial([root])).toEqual([
    { path: link, reason: "jwk" },
  ]);
});

it("warns once for a dangling junction and scans later siblings", async () => {
  const dangling = join(root, "a-link");
  await symlink(join(root, "missing"), dangling, "junction");
  const warning = `warning: skipping dangling link: ${dangling}`;
  expect(await cli(["--root", root])).toEqual({ code: 0, stderr: warning });
  const path = await fixture("b.json", '{"kty":"EC","d":"test"}');
  expect(await cli(["--root", root])).toEqual({
    code: 1,
    stderr: `${warning}\njwk: ${path}`,
  });
});

it.each(["nested link", "default stacks root"])(
  "fails closed when realpath returns ENOENT for a live %s",
  async (kind) => {
    const alias = join(root, kind === "nested link" ? "alias" : "stacks");
    await symlink(root, alias, "junction");
    canonicalAliases.set(alias, join(root, "missing"));
    expect(await cli(kind === "nested link" ? ["--root", root] : [])).toEqual({
      code: 1,
      stderr: "check-no-keys failed: check arguments and scan-root access",
    });
  },
);

it("ignores a nested dangling node_modules during an explicit scan", async () => {
  await symlink(join(root, "missing"), join(root, "node_modules"), "junction");
  expect(await cli(["--root", root])).toEqual({ code: 0, stderr: "" });
});

it("requires an excluded default repo entry but allows its target to be missing", async () => {
  const repo = join(root, "node_modules");
  const report = vi.fn();
  expect(await checkNoKeys([], repo, root, report)).toBe(1);
  await symlink(join(root, "missing"), repo, "junction");
  report.mockClear();
  expect(await checkNoKeys([], repo, root, report)).toBe(0);
  expect(report).not.toHaveBeenCalled();
});

it.each(["link", "node_modules"])(
  "fails closed for a dangling explicit root named %s",
  async (name) => {
    const alias = join(root, name);
    await symlink(join(root, "missing"), alias, "junction");
    expect(await cli(["--root", alias])).toEqual({
      code: 1,
      stderr: "check-no-keys failed: check arguments and scan-root access",
    });
  },
);

it("escapes control characters in dangling link warnings", async () => {
  const alias = join(root, "alias");
  await symlink(join(root, "missing"), alias, "junction");
  // Windows disallows ESC in filenames. Supply the real junction metadata
  // for a synthetic path so the warning goes through the same scanner code.
  vi.mocked(lstat).mockResolvedValueOnce(await lstat(alias));
  vi.mocked(stat).mockRejectedValueOnce(
    Object.assign(new Error(), { code: "ENOENT" }),
  );
  const warn = vi.fn();
  await findKeyMaterial([`${alias}\x1b[31m\x7f\x85`], warn);
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    `warning: skipping dangling link: ${alias}\\u001b[31m\\u007f\\u0085`,
  );
});

it.each(["EACCES", "EPERM", "ELOOP", "ENOTDIR"])(
  "fails closed when stat on a junction returns %s",
  async (code) => {
    const alias = join(root, "alias");
    await symlink(root, alias, "junction");
    vi.mocked(stat).mockRejectedValueOnce(Object.assign(new Error(), { code }));
    expect(await cli(["--root", root])).toEqual({
      code: 1,
      stderr: "check-no-keys failed: check arguments and scan-root access",
    });
  },
);

it("fails closed for a missing explicit root with an excluded name", async () => {
  expect((await cli(["--root", join(root, "node_modules")])).code).toBe(1);
});
