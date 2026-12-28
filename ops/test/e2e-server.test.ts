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
import { expect, it } from "vitest";
import {
  installE2EDependencies,
  prepareE2EServer,
  serveBuiltE2EWorkspace,
} from "../e2e-server.js";

import { createGitHistory } from "./git-history.js";
import { testTempBase } from "./temp-base.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

it("copies the server outside C without local secrets, dependencies or generated files", async () => {
  const root = testTempBase();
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
  const root = testTempBase();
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

    createGitHistory(source, "v1.0.0", "v2.0.0-new");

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

it("passes the restored pnpm store to the isolated dependency install", () => {
  const temp = mkdtempSync(join(testTempBase(), "e2e-pnpm-"));
  try {
    const recorder = join(temp, "record.cjs");
    const argv = join(temp, "args.json");
    writeFileSync(
      recorder,
      `require("node:fs").writeFileSync(process.env.ARGV_PATH, JSON.stringify(process.argv.slice(2)))`,
    );
    const store = join(temp, "provisioned", "cache", "pnpm");
    installE2EDependencies(temp, recorder, join(temp, "runner"), {
      ARGV_PATH: argv,
      npm_config_store_dir: store,
    });
    const args: string[] = JSON.parse(readFileSync(argv, "utf8"));
    expect(args.includes("--store-dir")).toBe(true);
    expect(args[args.indexOf("--store-dir") + 1] === store).toBe(true);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

it("serves a completed production build and stops on a failed build", async () => {
  const temp = mkdtempSync(join(testTempBase(), "e2e-next-"));
  try {
    const recorder = join(temp, "next.cjs");
    const calls = join(temp, "calls");
    writeFileSync(
      recorder,
      `
      const fs = require("node:fs");
      const args = process.argv.slice(2);
      fs.appendFileSync("calls", JSON.stringify(args) + "\\n");
      if (args.includes("build") && process.env.FAIL_BUILD) process.exitCode = 1;
    `,
    );
    const args = ["--filter", "@mellodifai/web", "exec", "next"];
    await expect(
      serveBuiltE2EWorkspace(temp, recorder, 3234, { FAIL_BUILD: "1" }),
    ).rejects.toThrow("build failed");
    expect(readFileSync(calls, "utf8").trim()).toBe(
      JSON.stringify([...args, "build"]),
    );
    writeFileSync(calls, "");
    await serveBuiltE2EWorkspace(temp, recorder, 3234, {});
    expect(
      readFileSync(calls, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual([
      [...args, "build"],
      [...args, "start", "-H", "127.0.0.1", "-p", "3234"],
    ]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
