import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import {
  installE2EDependencies,
  prepareE2EServer,
  serveBuiltE2EWorkspace,
} from "../e2e-server.js";

import { stagedServerCommand } from "../lib/e2e-workspace.js";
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
      if (args.includes("build") && process.env.FAIL_BUILD) process.exitCode = 29;
      if (args.includes("start")) process.exitCode = Number(process.env.START_CODE || 0);
    `,
    );
    const args = ["--filter", "@mellodifai/web", "exec", "next"];
    await expect(
      serveBuiltE2EWorkspace(temp, recorder, 3234, { FAIL_BUILD: "1" }),
    ).rejects.toMatchObject({
      message: "E2E Next build failed (exit 29)",
      exitCode: 29,
    });
    expect(readFileSync(calls, "utf8").trim()).toBe(
      JSON.stringify([...args, "build"]),
    );
    writeFileSync(calls, "");
    await expect(
      serveBuiltE2EWorkspace(temp, recorder, 3234, {}),
    ).rejects.toMatchObject({
      message: "E2E Next start failed (exit 0)",
      exitCode: 1,
    });
    expect(
      readFileSync(calls, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual([
      [...args, "build"],
      [...args, "start", "-H", "127.0.0.1", "-p", "3234"],
    ]);
    await expect(
      serveBuiltE2EWorkspace(temp, recorder, 3234, { START_CODE: "17" }),
    ).rejects.toMatchObject({
      message: "E2E Next start failed (exit 17)",
      exitCode: 17,
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

it("propagates the next start status from the wrapper and cleans its staged build", () => {
  const temp = mkdtempSync(join(testTempBase(), "stage-cli-"));
  try {
    const ops = join(temp, "source", "ops");
    mkdirSync(join(ops, "lib"), { recursive: true });
    writeFileSync(join(ops, "package.json"), '{"type":"module"}');
    for (const file of [
      "e2e-server.ts",
      "test-db-guard.ts",
      "lib/e2e-workspace.ts",
      "lib/worker-id.ts",
      "lib/envs.ts",
      "lib/runtime.ts",
      "lib/auth-origins.ts",
    ]) {
      copyFileSync(join(REPO_ROOT, "ops", file), join(ops, file));
    }
    const recorder = join(temp, "fake-pnpm.cjs");
    writeFileSync(
      recorder,
      `
      const fs = require("node:fs");
      if (process.argv.includes("build")) fs.mkdirSync(".next");
      if (process.argv.includes("start")) {
        fs.writeFileSync(process.env.TARGET_FILE, process.cwd());
        process.exitCode = 17;
      }
    `,
    );
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", join(ops, "e2e-server.ts"), "3234"],
      {
        cwd: join(REPO_ROOT, "ops"),
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEMP: temp,
          TMP: temp,
          TMPDIR: temp,
          MELLODIFAI_ROOT: temp,
          RUNNER_TEMP: temp,
          npm_execpath: recorder,
          TARGET_FILE: join(temp, "target"),
          TEST_DB_URL: "postgres://127.0.0.1:55336/test",
          SUPABASE_URL: "http://127.0.0.1:55335",
        },
      },
    );
    expect(result.status).toBe(17);
    expect(existsSync(readFileSync(join(temp, "target"), "utf8"))).toBe(false);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

it("removes only the runner's stage when the server tree was force-stopped", () => {
  const temp = mkdtempSync(join(testTempBase(), "stage-runner-"));
  try {
    const sibling = join(temp, "e2e-servers", "web-sibling");
    mkdirSync(sibling, { recursive: true });
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `
      import { mkdirSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { stagedServerCommand, workspacePath } from "./lib/e2e-workspace.ts";
      const [runtime] = process.argv.slice(1);
      const id = stagedServerCommand(runtime, 3234).split(" ").at(-2);
      const target = workspacePath(runtime, id);
      mkdirSync(join(target, ".next"), { recursive: true });
      writeFileSync(join(runtime, "target"), target);
    `,
        temp,
      ],
      { cwd: join(REPO_ROOT, "ops") },
    );
    expect(result.status).toBe(0);
    expect(existsSync(readFileSync(join(temp, "target"), "utf8"))).toBe(false);
    expect(existsSync(sibling)).toBe(true);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

it.each(["runner", "server"])(
  "warns once and preserves a successful %s exit after a locked stage",
  (entry) => {
    const temp = mkdtempSync(join(testTempBase(), "stage-exit-"));
    try {
      const child = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      import { join } from "node:path";
      import { prepareE2EServer } from "./e2e-server.ts";
      import { stagedServerCommand, workspacePath } from "./lib/e2e-workspace.ts";
      const [runtime, entry] = process.argv.slice(1);
      const source = join(runtime, "source");
      fs.mkdirSync(source);
      let target;
      if (entry === "runner") {
        const id = stagedServerCommand(runtime, 3234).split(" ").at(-2);
        target = workspacePath(runtime, id);
        fs.mkdirSync(target, { recursive: true });
      } else {
        target = await prepareE2EServer(source, runtime);
      }
      const remove = fs.rmSync;
      fs.rmSync = (path, options) => {
        if (path === target) throw Object.assign(new Error("locked"), { code: "EBUSY" });
        return remove(path, options);
      };
      syncBuiltinESMExports();
    `,
          temp,
          entry,
        ],
        { cwd: join(REPO_ROOT, "ops"), encoding: "utf8" },
      );
      expect(child.status).toBe(0);
      expect(child.stderr.trim().split(/\r?\n/)).toEqual([
        "E2E workspace cleanup failed; leaving stage for a later run",
      ]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  },
);

it.each(["runner", "server"])(
  "sweeps only abandoned local stages at %s startup",
  async (entry) => {
    const temp = mkdtempSync(join(testTempBase(), "stage-sweep-"));
    const runtime = join(temp, "runtime");
    const source = join(temp, "source");
    const root = join(runtime, "e2e-servers");
    try {
      mkdirSync(source);
      // Leave the actual stage and its ownership record as a hard kill would.
      const child = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          `
      import { prepareE2EServer } from "./e2e-server.ts";
      import { writeFileSync } from "node:fs";
      const [source, runtime, record] = process.argv.slice(1);
      writeFileSync(record, await prepareE2EServer(source, runtime));
      process.kill(process.pid, "SIGKILL");
    `,
          source,
          runtime,
          join(temp, "record"),
        ],
        { cwd: join(REPO_ROOT, "ops") },
      );
      expect(child.status).not.toBe(0);
      const stale = readFileSync(join(temp, "record"), "utf8");
      const outside = join(temp, "outside");
      mkdirSync(outside);
      writeFileSync(join(outside, "keep"), "intact");
      symlinkSync(outside, join(stale, "nested"), "junction");
      const owner = JSON.parse(readFileSync(stale + ".owner.json", "utf8"));
      const retained = [];
      for (const [name, fields] of [
        [`web-${randomUUID()}`, { server: process.pid }],
        [`web-${randomUUID()}`, { runner: process.pid }],
        [`web-${randomUUID()}`, { host: hostname() + "-other" }],
        [`web-${randomUUID()}`, { target: outside }],
        ["web-unrelated", {}],
      ] as const) {
        const target = join(root, name);
        mkdirSync(target);
        writeFileSync(
          target + ".owner.json",
          JSON.stringify({ ...owner, target, ...fields }),
        );
        retained.push(target);
      }
      const linked = join(root, `web-${randomUUID()}`);
      symlinkSync(outside, linked, "junction");
      writeFileSync(
        linked + ".owner.json",
        JSON.stringify({ ...owner, target: linked }),
      );
      if (entry === "runner") stagedServerCommand(runtime, 3234);
      else await prepareE2EServer(source, runtime);
      expect(existsSync(stale)).toBe(false);
      expect(existsSync(stale + ".owner.json")).toBe(false);
      for (const target of [...retained, linked])
        expect(existsSync(target)).toBe(true);
      expect(readFileSync(join(outside, "keep"), "utf8")).toBe("intact");
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  },
);

it("refuses a staging root redirected through a junction", async () => {
  const temp = mkdtempSync(join(testTempBase(), "stage-junction-"));
  try {
    const outside = join(temp, "outside");
    mkdirSync(outside);
    const runtime = join(temp, "redirect");
    symlinkSync(outside, runtime, "junction");
    stagedServerCommand(runtime, 3234);
    await expect(prepareE2EServer(temp, runtime)).rejects.toThrow(
      "plain directory",
    );
    expect(existsSync(join(outside, "e2e-servers"))).toBe(false);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
