import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { prepareE2EServer } from "../e2e-server.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

function writeGitObject(
  gitDir: string,
  type: "tree" | "commit" | "tag",
  body: string | Buffer,
): string {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  const raw = Buffer.concat([
    Buffer.from(`${type} ${payload.length}\0`, "utf8"),
    payload,
  ]);
  const sha = createHash("sha1").update(raw).digest("hex");
  const objectDir = join(gitDir, "objects", sha.slice(0, 2));
  mkdirSync(objectDir, { recursive: true });
  writeFileSync(join(objectDir, sha.slice(2)), deflateSync(raw));
  return sha;
}

// Builds a minimal valid git repository with one lightweight tag and one newer
// annotated tag without spawning nine sequential git processes during setup.
function writeGitTagFixture(source: string) {
  const gitDir = join(source, ".git");
  mkdirSync(join(gitDir, "refs/heads"), { recursive: true });
  mkdirSync(join(gitDir, "refs/tags"), { recursive: true });
  writeFileSync(join(gitDir, "HEAD"), "ref: refs/heads/main\n", "utf8");
  writeFileSync(
    join(gitDir, "config"),
    "[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = false\n",
    "utf8",
  );
  const emptyTree = writeGitObject(gitDir, "tree", Buffer.alloc(0));
  const firstEpoch = Math.floor(Date.parse("2026-11-10T10:00:00Z") / 1000);
  const secondEpoch = Math.floor(Date.parse("2026-11-26T10:00:00Z") / 1000);
  const firstCommit = writeGitObject(
    gitDir,
    "commit",
    `tree ${emptyTree}\nauthor Test <test@mellodifai.local> ${firstEpoch} +0000\ncommitter Test <test@mellodifai.local> ${firstEpoch} +0000\n\nfirst\n`,
  );
  writeFileSync(join(gitDir, "refs/tags/v1.0.0"), `${firstCommit}\n`, "utf8");
  const secondCommit = writeGitObject(
    gitDir,
    "commit",
    `tree ${emptyTree}\nparent ${firstCommit}\nauthor Test <test@mellodifai.local> ${secondEpoch} +0000\ncommitter Test <test@mellodifai.local> ${secondEpoch} +0000\n\nsecond\n`,
  );
  writeFileSync(join(gitDir, "refs/heads/main"), `${secondCommit}\n`, "utf8");
  const annotatedTag = writeGitObject(
    gitDir,
    "tag",
    `object ${secondCommit}\ntype commit\ntag v2.0.0-new\ntagger Test <test@mellodifai.local> ${secondEpoch} +0000\n\nNew release\n`,
  );
  writeFileSync(
    join(gitDir, "refs/tags/v2.0.0-new"),
    `${annotatedTag}\n`,
    "utf8",
  );
}

it("copies the server outside C without local secrets, dependencies or generated files", async () => {
  const root = process.env.RUNNER_TEMP ?? "E:/mellodifai/tmp";
  mkdirSync(root, { recursive: true });
  const fixture = mkdtempSync(join(root, "e2e-server-test-"));
  try {
    const source = join(fixture, "source");
    for (const dir of [
      "apps/web",
      "node_modules",
      ".git",
      ".claude/worktrees",
      "apps/web/.next",
    ]) {
      mkdirSync(join(source, dir), { recursive: true });
      writeFileSync(join(source, dir, "marker"), "fixture");
    }
    writeFileSync(join(source, "apps/web/.env.local"), "fixture-secret");
    writeFileSync(join(source, "apps/web/tsconfig.tsbuildinfo"), "cache");
    writeFileSync(join(source, "apps/web/page.ts"), "export default 1;");
    const target = await prepareE2EServer(source, join(fixture, "runtime"));
    expect(target.startsWith(join(fixture, "runtime"))).toBe(true);
    expect(readFileSync(join(target, "apps/web/page.ts"), "utf8")).toBe(
      "export default 1;",
    );
    for (const path of [
      "node_modules",
      ".git",
      ".claude",
      "apps/web/.next",
      "apps/web/.env.local",
      "apps/web/tsconfig.tsbuildinfo",
    ]) {
      expect(existsSync(join(target, path))).toBe(false);
    }
    await expect(
      prepareE2EServer(source, "C:/unsafe-runtime"),
    ).rejects.toThrow();
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

it("writes content/changelog/tags.json from live git tags when copying a git repo without .git", async () => {
  const root = process.env.RUNNER_TEMP ?? "E:/mellodifai/tmp";
  mkdirSync(root, { recursive: true });
  const fixture = mkdtempSync(join(root, "e2e-server-tags-"));
  try {
    const source = join(fixture, "source");
    mkdirSync(join(source, "apps/web/scripts/site-study"), { recursive: true });
    mkdirSync(join(source, "content/changelog"), { recursive: true });
    copyFileSync(
      join(REPO_ROOT, "apps/web/scripts/site-study/changelog-data.mjs"),
      join(source, "apps/web/scripts/site-study/changelog-data.mjs"),
    );

    writeGitTagFixture(source);

    const target = await prepareE2EServer(source, join(fixture, "runtime"));
    expect(existsSync(join(target, ".git"))).toBe(false);
    const snapshotPath = join(target, "content/changelog/tags.json");
    expect(existsSync(snapshotPath)).toBe(true);

    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
      tags: Array<{ tag: string }>;
    };
    expect(snapshot.tags.map((t) => t.tag)).toEqual(["v2.0.0-new", "v1.0.0"]);

    const { loadChangelogEntries } = (await import(
      pathToFileURL(
        join(target, "apps/web/scripts/site-study/changelog-data.mjs"),
      ).href
    )) as {
      loadChangelogEntries: (options: {
        repoRoot: string;
      }) => Array<{ tag: string }>;
    };
    const entries = loadChangelogEntries({ repoRoot: target });
    expect(entries.map((e) => e.tag)).toEqual(["v2.0.0-new", "v1.0.0"]);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}, 15_000);
