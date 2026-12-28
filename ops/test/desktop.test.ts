import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { hostname, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_ORIGINS,
  mcpResource,
  OWNER_STACK_PORTS,
  patOnlySite,
} from "../lib/auth-origins.js";
import {
  API_URL,
  appWindowArgs,
  backupBytesNeeded,
  backupFolder,
  buildStamp,
  DESKTOP,
  desktopBaseEnv,
  desktopBuildSteps,
  desktopEnvValues,
  desktopLoginErrorUrl,
  desktopPaths,
  desktopWebEnvFlags,
  engineSettings,
  folderBytes,
  formatEnvFile,
  freeBytes,
  isAppWindowProcess,
  isBackupFolder,
  isDesktopProcess,
  LAUNCHER_READY_PIPE_ENV,
  LAUNCHER_READY_SIGNAL,
  launchDesktopSignIn,
  listeningPorts,
  listRestorableBackups,
  MSG,
  parseEnvFile,
  pruneUpdateBackups,
  runDesktopBuild,
  SIGN_IN_PORTS,
  SIGN_IN_WAIT_MS,
  SITE_URL,
  StopFailed,
  shippedEngineRoot,
  signalLauncherReady,
  signInBeacon,
  signInLaunch,
  stopEverything,
  tsxLoaderUrl,
  usesCustomEngineFolder,
  validOwnerEmail,
  WEB_PORT,
  WORKER_KEYS_TEMPLATE,
  workerSettings,
} from "../lib/desktop.js";
import { ENV_TABLE, type StackEnv } from "../lib/envs.js";
import { nativePorts } from "../lib/native/layout.js";
import { assertTestStack } from "../test-db-guard.js";
import { fixture, installedMedia } from "./native/fixtures.js";

const passwords = { mdf_web: "web pass/&", mdf_auth: "auth" };
const secrets = { anon: "anon-key", service: "service-key" };

afterEach(() => vi.unstubAllEnvs());

const repo = fileURLToPath(new URL("../../", import.meta.url));

describe("desktop stack", () => {
  const ports = (env: StackEnv) =>
    [
      ...Object.values(ENV_TABLE[env].ports),
      ...Object.values(ENV_TABLE[env].listeners),
    ].filter((port): port is number => port !== null);

  it("keeps every port below the Windows dynamic range, where reserved blocks move", () => {
    for (const port of [...ports("desktop"), WEB_PORT])
      expect(port).toBeLessThan(49152);
  });

  it("shares no port, project or origin with any other stack", () => {
    const others = (Object.keys(ENV_TABLE) as StackEnv[]).filter(
      (env) => env !== "desktop",
    );
    for (const env of others) {
      for (const port of ports("desktop"))
        expect(ports(env)).not.toContain(port);
      expect(ENV_TABLE[env].projectId).not.toBe(DESKTOP.projectId);
      expect(ENV_TABLE[env].siteUrl).not.toBe(SITE_URL);
    }
    // The old CLI launcher used project "mellodifai", which is production's volume name.
    expect(DESKTOP.projectId).toBe("mellodifai_desktop");
  });

  it("runs real engines with a mail catcher and no Studio", () => {
    expect(DESKTOP.fakeStack).toBe(false);
    expect(DESKTOP.smtp).toBe("catcher");
    expect(DESKTOP.ports.studio).toBeNull();
    expect(SITE_URL).toBe("http://127.0.0.1:46300");
    expect(API_URL).toBe("http://127.0.0.1:46321");
  });

  it("is an owner stack: tests and e2e refuse it", () => {
    expect(OWNER_STACK_PORTS).toEqual(
      expect.arrayContaining([
        String(DESKTOP.ports.api),
        String(DESKTOP.ports.db),
      ]),
    );
    expect(() =>
      assertTestStack({
        SUPABASE_URL: API_URL,
        TEST_DB_URL: "postgresql://postgres:x@127.0.0.1:46322/postgres",
      }),
    ).toThrow(/non-test stack/);
  });

  it("serves PAT-only MCP from its own origin, like dev", () => {
    expect(patOnlySite(SITE_URL)).toBe(true);
    expect(patOnlySite(AUTH_ORIGINS.dev.siteUrl)).toBe(true);
    expect(patOnlySite(AUTH_ORIGINS.prod.siteUrl)).toBe(false);
    expect(patOnlySite(undefined)).toBe(false);
    expect(mcpResource(SITE_URL)).toBe("http://127.0.0.1:46300/api/mcp");
  });

  it("keeps its files under MELLODIFAI_ROOT", () => {
    const root = mkdtempSync(join(tmpdir(), "mdf-desktop-"));
    vi.stubEnv("MELLODIFAI_ROOT", root);
    const paths = desktopPaths();
    expect(paths.stack).toBe(join(root, "stacks", "desktop"));
    expect(paths.workerKeys).toBe(join(root, "config", "worker.env"));
    expect(paths.browser).toBe(join(root, "browser"));
  });

  it("runs every native listener inside its own block 46300-46329", () => {
    const native = Object.values(nativePorts("desktop")).filter(
      (port): port is number => port !== null,
    );
    const all = [...native, WEB_PORT];
    expect(new Set(all).size).toBe(all.length);
    for (const port of all) {
      expect(port).toBeGreaterThanOrEqual(46300);
      expect(port).toBeLessThanOrEqual(46329);
    }
    for (const env of ["dev", "e2e", "prod"] as StackEnv[])
      for (const port of Object.values(nativePorts(env)))
        expect(native).not.toContain(port);
    // The mail catcher needs both its web and SMTP listener, or status reports it stopped.
    expect(nativePorts("desktop").mailHttp).not.toBeNull();
    expect(nativePorts("desktop").mailSmtp).not.toBeNull();
  });

  it("never runs Docker or WSL: the controller drives the native runtime only", () => {
    const source = readFileSync(
      new URL("../desktop.ts", import.meta.url),
      "utf8",
    ).replaceAll(/^\s*(\/\/|\*).*$/gm, "");
    expect(source).not.toMatch(/docker|wsl/i);
    expect(source).toContain('runtime: "native"');
  });
});

describe("app window", () => {
  it("closes only Edge processes of this install's own profile", () => {
    const profile = "E:/MellodifAI/data/browser";
    const windows = "E:\\MellodifAI\\data\\browser";
    const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
    const line = (args: string) => `"${edge}" ${args}`;
    expect(
      isAppWindowProcess(
        line(`--app=http://127.0.0.1:46300 --user-data-dir=${windows} --x`),
        profile,
      ),
    ).toBe(true);
    expect(
      isAppWindowProcess(
        line(`--type=renderer --user-data-dir="${windows}"`),
        profile,
      ),
    ).toBe(true);
    // The owner's own Edge, another install's window, a longer folder name.
    expect(
      isAppWindowProcess(line("--profile-directory=Default"), profile),
    ).toBe(false);
    expect(
      isAppWindowProcess(
        line("--user-data-dir=E:\\Other\\data\\browser"),
        profile,
      ),
    ).toBe(false);
    expect(
      isAppWindowProcess(line(`--user-data-dir=${windows}2 --x`), profile),
    ).toBe(false);
  });

  it("opens the link as an app window with its own profile", () => {
    const args = appWindowArgs(
      "http://127.0.0.1:46321/auth/v1/verify?token=t&type=magiclink",
      "E:\\MellodifAI\\data\\browser",
    );
    expect(args[0]).toBe(
      "--app=http://127.0.0.1:46321/auth/v1/verify?token=t&type=magiclink",
    );
    expect(args).toContain("--user-data-dir=E:\\MellodifAI\\data\\browser");
    expect(args.some((arg) => arg.startsWith("--profile-directory"))).toBe(
      false,
    );
  });

  it("keeps the one-time sign-in link off Edge's command line and sends the window on", () => {
    const link =
      "http://127.0.0.1:46321/auth/v1/verify?token=secret-token-123&type=magiclink&redirect_to=http://127.0.0.1:46300/x</script>";
    const page = "E:\\MellodifAI\\data\\run\\sign-in.html";
    const { html, args } = signInLaunch(
      link,
      page,
      "E:\\MellodifAI\\data\\browser",
    );
    expect(args[0]).toBe("--app=file:///E:/MellodifAI/data/run/sign-in.html");
    expect(args.join(" ")).not.toContain("secret-token-123");
    // Run the page's own script: it must go to exactly the link, whatever it contains.
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    expect(script).not.toContain("</");
    const went: string[] = [];
    runInNewContext(script, {
      location: { replace: (url: string) => went.push(url) },
    });
    expect(went).toEqual([new URL(link).href]);
    expect(() => signInLaunch("javascript:alert(1)", page, "x")).toThrow();
  });
});

describe("desktop env files", () => {
  it("gives the web app no service key and the worker no database password", () => {
    const { web, worker } = desktopEnvValues(secrets, passwords);
    expect(Object.values(web).includes("service-key")).toBe(false);
    expect(web.MDF_WEB_DATABASE_URL).toBe(
      "postgresql://mdf_web:web%20pass%2F%26@127.0.0.1:46322/postgres",
    );
    expect(web.NEXT_PUBLIC_SUPABASE_URL).toBe(API_URL);
    expect(web.SITE_URL).toBe(SITE_URL);
    expect(worker.SUPABASE_URL === API_URL).toBe(true);
    expect(worker.SUPABASE_ANON_KEY === secrets.anon).toBe(true);
    expect(worker.SUPABASE_SERVICE_ROLE_KEY === secrets.service).toBe(true);
    expect(Object.hasOwn(worker, "MDF_WEB_DATABASE_URL")).toBe(false);
  });

  it("uses the host name for desktop identity and honors a configured worker ID", () => {
    vi.stubEnv("COMPUTERNAME", undefined);
    vi.stubEnv("WORKER_ID", undefined);
    const app = "I:/app";
    const paths = desktopPaths(fixture());
    const settings = () =>
      workerSettings(app, paths, undefined, engineSettings({}, app));
    expect(settings().WORKER_ID === `desktop-${hostname()}`).toBe(true);
    vi.stubEnv("WORKER_ID", "operator-id");
    expect(settings().WORKER_ID).toBe("operator-id");
  });

  it("gives the worker the fonts the installer ships, never the data folder's", () => {
    const cache = fixture();
    vi.stubEnv("MELLODIFAI_NATIVE_CACHE", cache);
    installedMedia(cache, "ffmpeg");
    installedMedia(cache, "yt-dlp");
    const paths = {
      root: "D:/data",
      workerKeys: "D:/keys.env",
      workerEnv: "D:/stack.env",
    };
    vi.stubEnv("COMPUTERNAME", "PC1");
    vi.stubEnv("WORKER_ID", undefined);
    const settings = workerSettings(
      "I:/MellodifAI/app",
      paths,
      "owner-1",
      engineSettings({}, "I:/MellodifAI/app"),
    );
    expect(settings.MELLODIFAI_FONTS).toBe(join("I:/MellodifAI/app", "fonts"));
    expect(settings.MELLODIFAI_ENGINE_ROOT).toBe(
      shippedEngineRoot("I:/MellodifAI/app"),
    );
    expect(settings.WORKER_ID).toBe("desktop-PC1");
    expect(settings.WORKER_OWNER_ID).toBe("owner-1");
    // Later files win: the stack's own keys override the owner's file.
    expect(settings.MDF_FFMPEG?.replaceAll("\\", "/")).toMatch(
      /\/ffmpeg\/[^/]+\/win32-x64\/bin\/ffmpeg\.exe$/u,
    );
    expect(settings.MDF_YTDLP?.replaceAll("\\", "/")).toMatch(
      /\/yt-dlp\/[^/]+\/win32-x64\/.*yt-dlp\.exe$/u,
    );
    expect(MSG.components).toContain("multimediali");
    expect(settings.WORKER_ENV_FILES).toBe("D:/keys.env;D:/stack.env");
    expect(
      workerSettings("I:/app", paths, undefined, engineSettings({}, "I:/app")),
    ).not.toHaveProperty("WORKER_OWNER_ID");
  });

  it("round-trips through the env file format and refuses line breaks", () => {
    const { web } = desktopEnvValues(secrets, passwords);
    expect(parseEnvFile(formatEnvFile(web))).toEqual(web);
    expect(() => formatEnvFile({ KEY: "a\nINJECTED=1" })).toThrow();
    expect(() => formatEnvFile({ "bad key": "x" })).toThrow();
  });

  it("reads the owner's keys file, skipping comments and quotes", () => {
    expect(
      parseEnvFile(
        "# KIE_API_KEY=\nKIE_API_KEY = 'abc'\n\nOPENROUTER_API_KEY=\"x y\"\nnot a line",
      ),
    ).toEqual({ KIE_API_KEY: "abc", OPENROUTER_API_KEY: "x y" });
  });

  it("rebuilds the web app when the version or a public value changes", () => {
    const { web } = desktopEnvValues(secrets, passwords);
    const stamp = buildStamp("v1", web);
    expect(buildStamp("v1", { ...web })).toBe(stamp);
    expect(buildStamp("v2", web)).not.toBe(stamp);
    expect(
      buildStamp("v1", { ...web, NEXT_PUBLIC_SUPABASE_ANON_KEY: "other" }),
    ).not.toBe(stamp);
    // A rotated database password needs no rebuild: it is read at run time.
    expect(
      buildStamp("v1", { ...web, MDF_WEB_DATABASE_URL: "postgresql://other" }),
    ).toBe(stamp);
  });
});

describe("desktop processes", () => {
  const app = "E:\\MellodifAI\\app";
  it("recognises only this install's web server on its port", () => {
    const web = `"E:\\MellodifAI\\node\\node.exe" E:\\MellodifAI\\app\\node_modules\\.pnpm\\next@16\\node_modules\\next\\dist\\bin\\next start --hostname 127.0.0.1 --port ${WEB_PORT}`;
    expect(isDesktopProcess("web", web, app)).toBe(true);
    expect(
      isDesktopProcess("web", web.replaceAll("MellodifAI\\app", "deploy"), app),
    ).toBe(false);
    expect(
      isDesktopProcess("web", web.replace(String(WEB_PORT), "3000"), app),
    ).toBe(false);
    expect(isDesktopProcess("worker", web, app)).toBe(false);
  });
  it("never takes a sibling install whose folder name starts with this one's", () => {
    const worker = `"E:\\MellodifAI\\node\\node.exe" E:\\MellodifAI\\app2\\node_modules\\tsx\\dist\\cli.mjs E:\\MellodifAI\\app2\\apps\\worker\\src\\main.ts`;
    expect(isDesktopProcess("worker", worker, app)).toBe(false);
    expect(
      isDesktopProcess("worker", worker.replaceAll("app2", "app"), app),
    ).toBe(true);
  });
  it("recognises the worker by its entry file, with either slash or --import loader", () => {
    expect(
      isDesktopProcess(
        "worker",
        "node --import file:///E:/MellodifAI/app/node_modules/tsx/dist/loader.mjs E:/MellodifAI/app/apps/worker/src/main.ts --stack=desktop",
        app,
      ),
    ).toBe(true);
    expect(
      isDesktopProcess(
        "worker",
        "node e:/mellodifai/app/node_modules/tsx/dist/cli.mjs E:/MellodifAI/app/apps/worker/src/main.ts",
        app,
      ),
    ).toBe(true);
    expect(
      isDesktopProcess(
        "worker",
        "node tsx E:\\mellodifai\\deploy\\apps\\worker\\src\\main.ts",
        app,
      ),
    ).toBe(false);
  });
});

describe("desktop backups and checks", () => {
  it("names backup folders by time so they sort and can be recognised", () => {
    const at = new Date("2026-11-13T01:02:03.004Z");
    const folder = backupFolder("E:\\x\\backups", at);
    expect(folder).toBe(
      join("E:\\x\\backups", "2026-11-13T01-02-03-004Z-desktop"),
    );
    expect(isBackupFolder("2026-11-13T01-02-03-004Z-desktop")).toBe(true);
    expect(isBackupFolder("2026-11-13T01-02-03-004Z-m1-final.sql")).toBe(false);
    expect(isBackupFolder("..")).toBe(false);
  });

  it("accepts plain emails only", () => {
    expect(validOwnerEmail("nome@esempio.it")).toBe(true);
    for (const bad of [
      "",
      "nome",
      "nome@",
      "a b@c.it",
      `${"x".repeat(250)}@c.it`,
    ])
      expect(validOwnerEmail(bad)).toBe(false);
  });

  it("starts the owner's keys file with no active entry", () => {
    expect(parseEnvFile(WORKER_KEYS_TEMPLATE)).toEqual({});
    expect(WORKER_KEYS_TEMPLATE).toContain("# KIE_API_KEY=\n");
  });
});

describe("desktop stop", () => {
  const steps = (overrides: Partial<Parameters<typeof stopEverything>[0]>) => {
    const calls: string[] = [];
    const step = (name: string) => async () => {
      calls.push(name);
    };
    return {
      calls,
      steps: {
        closeWindow: step("window"),
        killWorker: step("worker"),
        killWeb: step("web"),
        stopStack: step("stack"),
        listening: async () => [] as number[],
        clearState: () => {
          calls.push("state");
        },
        ...overrides,
      },
    };
  };

  it("fails, keeping its state, when the stack does not stop", async () => {
    const run = steps({
      stopStack: async () => {
        throw new Error("postgres did not stop");
      },
    });
    await expect(stopEverything(run.steps)).rejects.toThrow(StopFailed);
    expect(run.calls).toEqual(["window", "worker", "web"]);
  });

  it("fails while a port of the install still listens", async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as { port: number }).port;
    try {
      expect(await listeningPorts([port])).toEqual([port]);
      const run = steps({ listening: () => listeningPorts([port]) });
      await expect(stopEverything(run.steps)).rejects.toThrow(
        `still listening: ${port}`,
      );
      expect(run.calls).not.toContain("state");
    } finally {
      await new Promise((done) => server.close(done));
    }
    expect(await listeningPorts([port])).toEqual([]);
    const run = steps({ listening: () => listeningPorts([port]) });
    await stopEverything(run.steps);
    expect(run.calls).toEqual(["window", "worker", "web", "stack", "state"]);
  });
});

describe("desktop update backups", () => {
  it("keeps the newest three update backups and every backup of the owner's", () => {
    const dir = mkdtempSync(join(tmpdir(), "mdf-backups-"));
    const names = [1, 2, 3, 4, 5].map(
      (day) => `2026-11-0${day}T01-02-03-004Z-update`,
    );
    const own = [
      "2026-11-01T00-00-00-000Z-desktop",
      "2026-11-02T00-00-00-000Z-desktop",
    ];
    for (const name of [...names, ...own, "notes"]) {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, "manifest.json"), "{}");
    }
    try {
      expect(pruneUpdateBackups(dir).sort()).toEqual(names.slice(0, 2));
      expect(readdirSync(dir).sort()).toEqual(
        [...names.slice(2), ...own, "notes"].sort(),
      );
      expect(pruneUpdateBackups(dir)).toEqual([]);
      expect(backupFolder(dir, new Date(0), "update")).toBe(
        join(dir, "1970-01-01T00-00-00-000Z-update"),
      );
      expect(isBackupFolder("1970-01-01T00-00-00-000Z-update")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("measures the data and asks for its size, a fifth more and 1 GiB before a backup", () => {
    const dir = mkdtempSync(join(tmpdir(), "mdf-size-"));
    try {
      mkdirSync(join(dir, "a", "b"), { recursive: true });
      writeFileSync(join(dir, "a", "one"), Buffer.alloc(1000));
      writeFileSync(join(dir, "a", "b", "two"), Buffer.alloc(24));
      expect(folderBytes(dir)).toBe(1024);
      expect(folderBytes(join(dir, "missing"))).toBe(0);
      expect(backupBytesNeeded(10 * 1024 ** 3)).toBe(13 * 1024 ** 3);
      const free = freeBytes(dir);
      expect(free).toBeGreaterThan(0);
      // The real disk: a backup of more data than it can hold is refused up front.
      expect(backupBytesNeeded(free)).toBeGreaterThan(free);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("desktop engine and publishing", () => {
  const app = "I:\\MellodifAI\\app";
  const data = "I:\\MellodifAI\\data";
  const paths = {
    root: "D:/data",
    workerKeys: "D:/keys.env",
    workerEnv: "D:/stack.env",
  };

  it("points the desktop engine at the shipped copy by default and ships every file needed for drafting, kie and balance (Finding 1)", () => {
    const shipped = shippedEngineRoot(repo);
    expect(engineSettings({}, repo)).toEqual({
      MELLODIFAI_ENGINE_ROOT: shipped,
      WORKER_PUBLISHING: "off",
    });
    for (const rel of [
      ["tools", "kie.mjs"],
      ["versions", "it", "lyrics.txt"],
      ["versions", "it", "title.txt"],
      ["versions", "it", "style.txt"],
      ["versions", "en", "lyrics.txt"],
      ["versions", "en", "title.txt"],
      ["versions", "en", "style.txt"],
    ]) {
      expect(
        existsSync(join(shipped, ...rel)),
        `shipped engine missing ${rel.join("/")}`,
      ).toBe(true);
    }
  });

  it("keeps the engine on the app's shipped copy and publishing off until the owner sets his own", () => {
    const own = {
      MELLODIFAI_ENGINE_ROOT: shippedEngineRoot(app),
      WORKER_PUBLISHING: "off",
    };
    expect(engineSettings({}, app)).toEqual(own);
    // Publishing alone is not enough: it needs the owner's own engine and credentials.
    expect(engineSettings({ MELLODIFAI_PUBLISHING: "on" }, app)).toEqual(own);
    // Production's engine folder (its YouTube token) is refused in any letter case.
    expect(
      engineSettings(
        {
          MELLODIFAI_ENGINE_ROOT: "c:/users/someone/documents/SUNO-REMAKE/",
          MELLODIFAI_PUBLISHING: "on",
        },
        app,
      ),
    ).toEqual(own);
    expect(
      engineSettings({ MELLODIFAI_ENGINE_ROOT: "F:/mine/engine" }, app),
    ).toEqual({
      MELLODIFAI_ENGINE_ROOT: resolve("F:/mine/engine"),
      WORKER_PUBLISHING: "off",
    });
    expect(
      engineSettings(
        {
          MELLODIFAI_ENGINE_ROOT: "F:/mine/engine",
          MELLODIFAI_PUBLISHING: "on",
        },
        app,
      ).WORKER_PUBLISHING,
    ).toBe("on");
    expect(usesCustomEngineFolder({}, app)).toBe(false);
    expect(
      usesCustomEngineFolder({ MELLODIFAI_ENGINE_ROOT: "C:/mine/engine" }, app),
    ).toBe(false);
    expect(
      usesCustomEngineFolder({ MELLODIFAI_ENGINE_ROOT: "F:/mine/engine" }, app),
    ).toBe(true);
    expect(
      workerSettings(app, paths, "owner-1", engineSettings({}, app))
        .MDF_CUSTOM_ENGINE,
    ).toBe("0");
    expect(
      workerSettings(
        app,
        paths,
        "owner-1",
        engineSettings({ MELLODIFAI_ENGINE_ROOT: "F:/mine/engine" }, app),
      ).MDF_CUSTOM_ENGINE,
    ).toBe("1");
  });

  it("starts the real worker and remake code with every path inside the app install and data folder", () => {
    const settings = workerSettings(
      app,
      { ...paths, root: data },
      "owner-1",
      engineSettings({}, app),
    );
    // What baseEnv in desktop.ts adds for every process of the app.
    const env: NodeJS.ProcessEnv = {
      ...desktopBaseEnv(process.env, data),
      ...settings,
      // The fake data folder does not exist; keep tsx from writing its cache in it.
      TSX_DISABLE_CACHE: "1",
    };
    const module = (...parts: string[]) =>
      JSON.stringify(pathToFileURL(join(repo, ...parts)).href);
    const script = `Promise.all([
      import(${module("apps", "worker", "src", "stages", "utils.ts")}),
      import(${module("apps", "worker", "src", "paths.ts")}),
      import(${module("apps", "worker", "src", "comfy", "config.ts")}),
      import(${module("packages", "remake", "src", "paths.ts")}),
      import(${module("apps", "worker", "src", "publishing", "gate.ts")}),
      import(${module("apps", "worker", "src", "main.ts")}),
    ]).then(([u, p, c, r, g, m]) => console.log(JSON.stringify({
      local: m.localEnginesOn(),
      paths: [u.ENGINE_ROOT, ...Object.values(p.workerPaths()).filter((v) => typeof v === "string"),
        c.COMFY_CONFIG.root, c.COMFY_CONFIG.dataDir, c.COMFY_CONFIG.pidFile, c.COMFY_CONFIG.logFile,
        r.ENGINE_ROOT, r.STEMS_PYTHON, r.runtimeRoot()],
      publishing: g.publishingOn(),
    })))`;
    const out = execFileSync(
      process.execPath,
      ["--import", "tsx", "-e", script],
      {
        cwd: join(repo, "apps", "worker"),
        env,
        encoding: "utf8",
      },
    );
    const result = JSON.parse(out.trim().split(/\r?\n/u).at(-1) ?? "") as {
      paths: string[];
      publishing: boolean;
      local: boolean;
    };
    // No ComfyUI: the shared port 8188 is production's server.
    expect(result.local).toBe(false);
    expect(result.paths[0]).toBe(shippedEngineRoot(app));
    const outside = result.paths.filter((path) =>
      [data, app].every((root) => {
        const rel = relative(root, resolve(path));
        return rel.startsWith("..") || isAbsolute(rel);
      }),
    );
    expect(outside).toEqual([]);
    expect(result.publishing).toBe(false);
  });
});

describe("desktop engine folder choice", () => {
  const app = "I:\\MellodifAI\\app";
  const own = {
    MELLODIFAI_ENGINE_ROOT: shippedEngineRoot(app),
    WORKER_PUBLISHING: "off",
  };

  it("refuses any engine folder on C:", () => {
    expect(
      engineSettings(
        {
          MELLODIFAI_ENGINE_ROOT: "c:\\Engines\\mine",
          MELLODIFAI_PUBLISHING: "on",
        },
        app,
      ),
    ).toEqual(own);
  });

  it.skipIf(process.platform !== "win32")(
    "refuses production's engine folder reached through a junction, or a folder inside it",
    () => {
      const base = mkdtempSync(join(tmpdir(), "mdf-engine-"));
      try {
        const production = join(base, "suno-remake");
        mkdirSync(join(production, "publish"), { recursive: true });
        const link = join(base, "my-engine");
        symlinkSync(production, link, "junction");
        const keys = (root: string) => ({
          MELLODIFAI_ENGINE_ROOT: root,
          MELLODIFAI_PUBLISHING: "on",
        });
        for (const root of [
          link,
          join(link, "publish"),
          production.toUpperCase(),
        ])
          expect(engineSettings(keys(root), app, [production])).toEqual(own);
        const mine = join(base, "mine");
        mkdirSync(mine);
        expect(engineSettings(keys(mine), app, [production])).toEqual({
          MELLODIFAI_ENGINE_ROOT: mine,
          WORKER_PUBLISHING: "on",
        });
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    },
  );
});

describe("desktop sign-in page lifetime", () => {
  it("knows when the app window has loaded the page, and gives up after its deadline", async () => {
    const link =
      "http://127.0.0.1:46321/auth/v1/verify?token=t-1&type=magiclink";
    const beacon = await signInBeacon(10_000, [0]);
    const { html } = signInLaunch(
      link,
      "E:\\x\\sign-in.html",
      "E:\\x\\b",
      beacon.url,
    );
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    const went: string[] = [];
    const sent: Promise<Response>[] = [];
    // The window's own script: it reports itself loaded, then goes to the link.
    runInNewContext(script, {
      location: { replace: (url: string) => went.push(url) },
      navigator: {
        sendBeacon: (url: string) => {
          sent.push(fetch(url, { method: "POST" }));
          return true;
        },
      },
    });
    await Promise.all(sent);
    expect(await beacon.loaded).toBe(true);
    expect(went).toEqual([new URL(link).href]);
    // A page nobody loads: the wait ends at the deadline with false.
    const late = await signInBeacon(300, [0]);
    expect(await late.loaded).toBe(false);
    // A wrong path never counts as loaded.
    const other = await signInBeacon(500, [0]);
    await fetch(`${new URL(other.url).origin}/wrong`, { method: "POST" }).catch(
      () => null,
    );
    expect(await other.loaded).toBe(false);
  });
});

describe("desktop worker environment", () => {
  it("sets every path variable the worker and its packages read, all inside the install", () => {
    const install = "I:\\MellodifAI-App";
    const app = join(install, "app");
    const data = join(install, "data");
    const sources = [
      ["apps", "worker", "src", "paths.ts"],
      ["apps", "worker", "src", "runtime.ts"],
      ["apps", "worker", "src", "workspace.ts"],
      ["packages", "remake", "src", "paths.ts"],
      ["packages", "remake", "src", "embed.ts"],
      ["packages", "visualizer", "scripts", "render.mjs"],
    ];
    const names = new Set<string>();
    for (const parts of sources)
      for (const match of readFileSync(join(repo, ...parts), "utf8").matchAll(
        /\benv\.([A-Z][A-Z0-9_]+)/gu,
      ))
        names.add(match[1] as string);
    expect(names.size).toBeGreaterThan(8);
    // The owner's shell may carry any of them, pointing at production.
    const parent: NodeJS.ProcessEnv = {
      PATH: "C:\\Windows",
      RUNNER_TEMP: "E:\\mellodifai",
    };
    for (const name of names) parent[name] = "E:\\mellodifai\\x";
    const env = {
      ...desktopBaseEnv(parent, data),
      ...workerSettings(
        app,
        { root: data, workerKeys: "k", workerEnv: "w" },
        "o",
        engineSettings({}, app),
      ),
    };
    const outside: string[] = [];
    for (const name of names) {
      // RUNNER_TEMP would replace the runtime root: it must not reach the worker at all.
      // So would WORKER_FAKE switch the real engines off.
      if (name === "RUNNER_TEMP" || name === "WORKER_FAKE") {
        if (name in env) outside.push(name);
        continue;
      }
      const value = env[name];
      if (value === undefined) {
        outside.push(`${name} unset`);
        continue;
      }
      // A bare command (python) is looked up on PATH, not a production folder.
      if (!/[\\/]/u.test(value)) continue;
      const inside = [data, app].some((root) => {
        const rel = relative(root, resolve(value));
        return !rel.startsWith("..") && !isAbsolute(rel);
      });
      if (!inside) outside.push(`${name}=${value}`);
    }
    expect(outside).toEqual([]);
  });

  it("strips MELLODIFAI_TRUSTED_PROXY and MELLODIFAI_LAUNCHER_READY_PIPE from desktop web env", () => {
    const env = desktopBaseEnv(
      {
        PATH: "C:\\Windows",
        MELLODIFAI_TRUSTED_PROXY: "x-forwarded-for",
        [LAUNCHER_READY_PIPE_ENV]: "\\\\.\\pipe\\mellodifai-ready-123",
      },
      "D:\\data",
    );
    expect(env.MELLODIFAI_TRUSTED_PROXY).toBeUndefined();
    expect(env[LAUNCHER_READY_PIPE_ENV]).toBeUndefined();
  });
});

describe("desktop sign-in check port", () => {
  it("listens inside the app's own block, on a port no service uses, and waits at most 60 s", async () => {
    const services = [
      WEB_PORT,
      ...Object.values(nativePorts("desktop")).filter(
        (port): port is number => port !== null,
      ),
    ];
    for (const port of SIGN_IN_PORTS) {
      expect(port).toBeGreaterThanOrEqual(46300);
      expect(port).toBeLessThanOrEqual(46329);
      expect(services).not.toContain(port);
    }
    expect(SIGN_IN_WAIT_MS).toBeLessThanOrEqual(60_000);
    // The first free port of the list: here the first one is taken.
    const blocker = createServer();
    await new Promise<void>((done) => blocker.listen(0, "127.0.0.1", done));
    try {
      const occupied = (blocker.address() as { port: number }).port;
      const beacon = await signInBeacon(200, [occupied, 0]);
      const port = Number(new URL(beacon.url).port);
      expect(port).toBeGreaterThan(0);
      expect(port).not.toBe(occupied);
      expect(await beacon.loaded).toBe(false);
    } finally {
      await new Promise((done) => blocker.close(done));
    }
  });
});

describe("desktop web build", () => {
  it("runs recipe validation before next build in ops/desktop.ts", () => {
    const source = readFileSync(
      new URL("../desktop.ts", import.meta.url),
      "utf8",
    ).replaceAll(/^\s*(\/\/|\*).*$/gm, "");
    expect(source).toContain("runDesktopBuild(");
    expect(source).toContain("desktopBuildSteps(");
    expect(source).not.toMatch(/\[\s*next\s*,\s*["']build["']\s*\]/);

    const steps = desktopBuildSteps({
      tsxLoader: "file:///tsx/dist/loader.mjs",
      webDir: "/app/apps/web",
      next: "/next/bin",
    });
    expect(steps).toEqual([
      {
        name: "validate-recipes",
        args: [
          "--import",
          "file:///tsx/dist/loader.mjs",
          join("/app/apps/web", "scripts", "validate-recipes.ts"),
        ],
      },
      {
        name: "next-build",
        args: ["/next/bin", "build"],
      },
    ]);

    const webPkg = JSON.parse(
      readFileSync(join(repo, "apps", "web", "package.json"), "utf8"),
    ) as { scripts?: Record<string, string> };
    expect(webPkg.scripts?.["validate:recipes"]).toBe(
      "tsx scripts/validate-recipes.ts",
    );
    expect(
      webPkg.scripts?.build?.startsWith("pnpm run validate:recipes &&"),
    ).toBe(true);
  });

  it("stops before next build when recipe validation fails, and proceeds when valid", async () => {
    const webDir = join(repo, "apps", "web");
    const tsxLoader = tsxLoaderUrl(join(repo, "ops", "package.json"));
    const next = createRequire(join(webDir, "package.json")).resolve(
      "next/dist/bin/next",
    );
    const steps = desktopBuildSteps({ tsxLoader, webDir, next });

    const base = mkdtempSync(join(tmpdir(), "mdf-desktop-build-"));
    try {
      const contentDir = join(base, "content");
      const mediaDir = join(base, "media");
      const manifestPath = join(base, "assets.manifest.json");
      mkdirSync(join(contentDir, "desktop-broken-recipe"), { recursive: true });
      mkdirSync(mediaDir, { recursive: true });
      writeFileSync(
        manifestPath,
        JSON.stringify({ schemaVersion: 1, assets: [] }),
      );
      writeFileSync(
        join(contentDir, "desktop-broken-recipe", "recipe.json"),
        JSON.stringify({
          slug: "desktop-broken-recipe",
          kind: "not-a-valid-kind",
        }),
      );

      let nextBuildCalled = false;
      let brokenOutput = "";
      const brokenCode = await runDesktopBuild(steps, async (step) => {
        if (step.name === "next-build") {
          nextBuildCalled = true;
          return 0;
        }
        const res = spawnSync(process.execPath, step.args, {
          cwd: webDir,
          env: {
            ...process.env,
            MDF_RECIPES_CONTENT_DIR: contentDir,
            MDF_RECIPES_MEDIA_DIR: mediaDir,
            MDF_RECIPES_MANIFEST: manifestPath,
          },
          encoding: "utf8",
          windowsHide: true,
        });
        brokenOutput += `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
        return res.status ?? -1;
      });
      expect(brokenCode).not.toBe(0);
      expect(brokenOutput).toMatch(/desktop-broken-recipe/u);
      expect(nextBuildCalled).toBe(false);

      let validOutput = "";
      const validCode = await runDesktopBuild(steps, async (step) => {
        if (step.name === "next-build") {
          nextBuildCalled = true;
          return 0;
        }
        const res = spawnSync(process.execPath, step.args, {
          cwd: webDir,
          env: {
            ...process.env,
            MDF_RECIPES_CONTENT_DIR: "",
            MDF_RECIPES_MEDIA_DIR: "",
            MDF_RECIPES_MANIFEST: "",
          },
          encoding: "utf8",
          windowsHide: true,
        });
        validOutput += `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
        return res.status ?? -1;
      });
      expect(validCode).toBe(0);
      expect(validOutput).toContain("Validated ");
      expect(nextBuildCalled).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("desktop web key flags and restore safety backup (T48)", () => {
  it("passes boolean-only desktop key flags and never exposes secret values", () => {
    const empty = desktopWebEnvFlags({});
    expect(empty).toEqual({
      MDF_DESKTOP: "1",
      MDF_KEY_OPENROUTER: "0",
      MDF_KEY_KIE: "0",
    });

    const configured = desktopWebEnvFlags({
      OPENROUTER_API_KEY: "sk-or-v1-secret-123",
      KIE_API_KEY: "kie-secret-456",
    });
    expect(configured).toEqual({
      MDF_DESKTOP: "1",
      MDF_KEY_OPENROUTER: "1",
      MDF_KEY_KIE: "1",
    });
    expect(JSON.stringify(configured)).not.toContain("secret");
  });

  it("delivers the private one-time sign-in page through the default browser when Edge is missing (Finding 1)", async () => {
    const written = new Map<string, string>();
    const removed: string[] = [];
    const spawned: { command: string; args: string[] }[] = [];
    const logs: string[] = [];
    const pagePath = "E:\\MellodifAI\\data\\run\\sign-in.html";
    const oneTimeLink =
      "http://127.0.0.1:46300/auth/confirm?token_hash=secret-one-time-token&type=magiclink";

    const result = await launchDesktopSignIn({
      siteUrl: SITE_URL,
      browserDir: "E:\\MellodifAI\\data\\browser",
      signInPagePath: pagePath,
      edgeExe: null,
      ownerExists: true,
      createLink: async () => oneTimeLink,
      startBeacon: async () => ({
        url: "http://127.0.0.1:46301/beacon-id",
        loaded: Promise.resolve(true),
      }),
      writePrivateFile: async (path, content) => {
        written.set(path, content);
      },
      removeFile: (path) => removed.push(path),
      ensureBrowserDir: () => {},
      spawnBrowser: (command, args) => spawned.push({ command, args }),
      log: (line) => logs.push(line),
    });

    expect(result).toEqual({ mode: "default", signedIn: true, reason: null });
    expect(written.get(pagePath)).toContain(oneTimeLink);
    expect(spawned).toEqual([
      {
        command: "rundll32.exe",
        args: ["url.dll,FileProtocolHandler", pathToFileURL(pagePath).href],
      },
    ]);
    // The one-time token never appears on any process command line.
    expect(JSON.stringify(spawned)).not.toContain("secret-one-time-token");
    expect(removed).toEqual([pagePath, pagePath]);
  });

  it("keeps the private sign-in page readable for a slow browser after 15 s without a beacon and deletes it on the next launch (Finding 3)", async () => {
    vi.useFakeTimers();
    const files = new Map<string, string>();
    const pagePath = "E:\\MellodifAI\\data\\run\\sign-in.html";
    const oneTimeLink =
      "http://127.0.0.1:46300/auth/confirm?token_hash=slow-browser-token&type=magiclink";
    try {
      const first = await launchDesktopSignIn({
        siteUrl: SITE_URL,
        browserDir: "E:\\MellodifAI\\data\\browser",
        signInPagePath: pagePath,
        edgeExe: null,
        ownerExists: true,
        createLink: async () => oneTimeLink,
        startBeacon: async () => {
          throw new Error("No free sign-in check port in 46301-46305");
        },
        writePrivateFile: async (path, content) => {
          files.set(path, content);
        },
        removeFile: (path) => {
          files.delete(path);
        },
        ensureBrowserDir: () => {},
        spawnBrowser: () => {},
        log: () => {},
      });

      expect(first).toEqual({ mode: "default", signedIn: true, reason: null });
      // A slow cold-starting browser opens the private page 15 s later: it must still be there.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(files.get(pagePath)).toContain(oneTimeLink);

      // Even if a beacon timed out before the browser finished starting, do not delete early.
      const timedOut = await launchDesktopSignIn({
        siteUrl: SITE_URL,
        browserDir: "E:\\MellodifAI\\data\\browser",
        signInPagePath: pagePath,
        edgeExe: null,
        ownerExists: true,
        createLink: async () => oneTimeLink,
        startBeacon: async () => ({
          url: "http://127.0.0.1:46301/b",
          loaded: Promise.resolve(false),
        }),
        writePrivateFile: async (path, content) => {
          files.set(path, content);
        },
        removeFile: (path) => {
          files.delete(path);
        },
        ensureBrowserDir: () => {},
        spawnBrowser: () => {},
        log: () => {},
      });
      expect(timedOut).toEqual({
        mode: "default",
        signedIn: true,
        reason: null,
      });
      expect(files.get(pagePath)).toContain(oneTimeLink);

      // On the next launch (even if link minting fails), any leftover private page is removed.
      await launchDesktopSignIn({
        siteUrl: SITE_URL,
        browserDir: "E:\\MellodifAI\\data\\browser",
        signInPagePath: pagePath,
        edgeExe: null,
        ownerExists: true,
        createLink: async () => {
          throw new Error("auth down");
        },
        startBeacon: async () => {
          throw new Error("unused");
        },
        writePrivateFile: async (path, content) => {
          files.set(path, content);
        },
        removeFile: (path) => {
          files.delete(path);
        },
        ensureBrowserDir: () => {},
        spawnBrowser: () => {},
        log: () => {},
      });
      expect(files.has(pagePath)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens /login with the real desktop_error reason instead of looping when no link can be minted (Finding 1)", async () => {
    const spawned: { command: string; args: string[] }[] = [];
    const written: string[] = [];

    const linkFailed = await launchDesktopSignIn({
      siteUrl: SITE_URL,
      browserDir: "E:\\MellodifAI\\data\\browser",
      signInPagePath: "E:\\MellodifAI\\data\\run\\sign-in.html",
      edgeExe: null,
      ownerExists: true,
      createLink: async () => {
        throw new Error("auth down");
      },
      startBeacon: async () => ({
        url: "http://127.0.0.1:46301/b",
        loaded: Promise.resolve(true),
      }),
      writePrivateFile: async (path) => {
        written.push(path);
      },
      removeFile: () => {},
      ensureBrowserDir: () => {},
      spawnBrowser: (command, args) => spawned.push({ command, args }),
      log: () => {},
    });

    expect(linkFailed).toEqual({
      mode: "default",
      signedIn: false,
      reason: "link-failed",
    });
    expect(written).toEqual([]);
    expect(spawned).toEqual([
      {
        command: "rundll32.exe",
        args: [
          "url.dll,FileProtocolHandler",
          desktopLoginErrorUrl(SITE_URL, "link-failed"),
        ],
      },
    ]);

    spawned.length = 0;
    const noOwner = await launchDesktopSignIn({
      siteUrl: SITE_URL,
      browserDir: "E:\\MellodifAI\\data\\browser",
      signInPagePath: "E:\\MellodifAI\\data\\run\\sign-in.html",
      edgeExe: "C:\\Edge\\msedge.exe",
      ownerExists: false,
      createLink: async () => "http://127.0.0.1:46300/unused",
      startBeacon: async () => ({
        url: "http://127.0.0.1:46301/b",
        loaded: Promise.resolve(true),
      }),
      writePrivateFile: async (path) => {
        written.push(path);
      },
      removeFile: () => {},
      ensureBrowserDir: () => {},
      spawnBrowser: (command, args) => spawned.push({ command, args }),
      log: () => {},
    });
    expect(noOwner).toEqual({
      mode: "edge",
      signedIn: false,
      reason: "no-owner",
    });
    expect(spawned[0]?.command).toBe("C:\\Edge\\msedge.exe");
    expect(spawned[0]?.args[0]).toBe(
      `--app=${desktopLoginErrorUrl(SITE_URL, "no-owner")}`,
    );
  });

  it("signals the launcher immediately after opening the browser, before waiting for the sign-in beacon", async () => {
    const events: string[] = [];
    let resolveBeacon: (loaded: boolean) => void = () => {};
    const beaconLoaded = new Promise<boolean>((done) => {
      resolveBeacon = done;
    });
    const removed: string[] = [];
    const pagePath = "E:\\MellodifAI\\data\\run\\sign-in.html";

    const launchPromise = launchDesktopSignIn({
      siteUrl: SITE_URL,
      browserDir: "E:\\MellodifAI\\data\\browser",
      signInPagePath: pagePath,
      edgeExe: "C:\\Edge\\msedge.exe",
      ownerExists: true,
      createLink: async () =>
        "http://127.0.0.1:46300/auth/confirm?token_hash=ready-signal-test&type=magiclink",
      startBeacon: async () => ({
        url: "http://127.0.0.1:46301/beacon",
        loaded: beaconLoaded,
      }),
      writePrivateFile: async () => {
        events.push("write");
      },
      removeFile: (path) => {
        removed.push(path);
        events.push("remove");
      },
      ensureBrowserDir: () => {},
      spawnBrowser: () => {
        events.push("spawn");
      },
      onBrowserOpened: () => {
        events.push("signal-ready");
      },
      log: () => {},
    });

    // Wait a few microtasks so writePrivateFile + spawnBrowser + onBrowserOpened run while beaconLoaded is still pending.
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(events).toEqual(["remove", "write", "spawn", "signal-ready"]);

    resolveBeacon(true);
    const result = await launchPromise;
    expect(result).toEqual({ mode: "edge", signedIn: true, reason: null });
    expect(events).toEqual([
      "remove",
      "write",
      "spawn",
      "signal-ready",
      "remove",
    ]);
    expect(removed).toEqual([pagePath, pagePath]);

    // Error-redirect branch (!link) also signals right after opening the browser.
    let errorSignaled = false;
    await launchDesktopSignIn({
      siteUrl: SITE_URL,
      browserDir: "E:\\MellodifAI\\data\\browser",
      signInPagePath: pagePath,
      edgeExe: "C:\\Edge\\msedge.exe",
      ownerExists: false,
      createLink: async () => "unused",
      startBeacon: async () => ({
        url: "http://127.0.0.1:46301/unused",
        loaded: Promise.resolve(true),
      }),
      writePrivateFile: async () => {},
      removeFile: () => {},
      ensureBrowserDir: () => {},
      spawnBrowser: () => {},
      onBrowserOpened: () => {
        errorSignaled = true;
      },
      log: () => {},
    });
    expect(errorSignaled).toBe(true);

    // If spawnBrowser throws, onBrowserOpened is never called so launcher falls back to error exit.
    let signaledAfterThrow = false;
    await expect(
      launchDesktopSignIn({
        siteUrl: SITE_URL,
        browserDir: "E:\\MellodifAI\\data\\browser",
        signInPagePath: pagePath,
        edgeExe: "C:\\Edge\\msedge.exe",
        ownerExists: false,
        createLink: async () => "unused",
        startBeacon: async () => ({
          url: "http://127.0.0.1:46301/unused",
          loaded: Promise.resolve(true),
        }),
        writePrivateFile: async () => {},
        removeFile: () => {},
        ensureBrowserDir: () => {},
        spawnBrowser: () => {
          throw new Error("spawn failed");
        },
        onBrowserOpened: () => {
          signaledAfterThrow = true;
        },
        log: () => {},
      }),
    ).rejects.toThrow("spawn failed");
    expect(signaledAfterThrow).toBe(false);

    // signalLauncherReady writes the ready line and never throws when the pipe is absent.
    const dir = mkdtempSync(join(tmpdir(), "mdf-ready-pipe-"));
    try {
      const target = join(dir, "pipe-sim.txt");
      writeFileSync(target, "", "utf8");
      const logs: string[] = [];
      expect(signalLauncherReady(target, (l) => logs.push(l))).toBe(true);
      expect(readFileSync(target, "utf8")).toBe(LAUNCHER_READY_SIGNAL);
      expect(logs).toEqual([]);
      expect(signalLauncherReady(undefined, (l) => logs.push(l))).toBe(false);
      expect(logs).toEqual([]);
      expect(
        signalLauncherReady(join(dir, "missing-pipe"), (l) => logs.push(l)),
      ).toBe(false);
      expect(logs.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("signals the real GUI launcher from ops openBrowser while the sign-in beacon is still pending", async () => {
    const launcherModuleUrl = pathToFileURL(
      join(repo, "apps", "windows", "src", "launcher.mjs"),
    ).href;
    const { buildLauncher } = (await import(launcherModuleUrl)) as {
      buildLauncher: (outExe: string, opts?: { tempBase?: string }) => string;
    };
    const realRunUrl = pathToFileURL(
      join(repo, "apps", "windows", "src", "run.mjs"),
    ).href;
    const opsDesktopUrl = pathToFileURL(join(repo, "ops", "desktop.ts")).href;
    const loader = tsxLoaderUrl(join(repo, "ops", "package.json"));

    const install = mkdtempSync(join(tmpdir(), "mdf-ops-launcher-"));
    const launcherExe = join(install, "MellodifAI.exe");
    const nodeDir = join(install, "node");
    const srcDir = join(install, "app", "apps", "windows", "src");
    mkdirSync(srcDir, { recursive: true });
    const runnerTs = join(install, "open-browser-runner.mts");
    try {
      buildLauncher(launcherExe, { tempBase: tmpdir() });
      const monitors = execFileSync(launcherExe, ["work-areas"], {
        encoding: "utf8",
        windowsHide: true,
      });
      expect(monitors).toMatch(/^1 -?\d+ -?\d+ [1-9]\d* [1-9]\d*$/mu);
      // The launcher needs node/node.exe. Keep the executable outside the tree
      // being removed so Windows image locks cannot prevent fixture teardown.
      symlinkSync(dirname(process.execPath), nodeDir, "junction");
      writeFileSync(
        runnerTs,
        [
          "import { existsSync, writeFileSync } from 'node:fs';",
          `import { openBrowser } from ${JSON.stringify(opsDesktopUrl)};`,
          "const arg = (flag: string) => {",
          "  const idx = process.argv.indexOf(flag);",
          "  return idx >= 0 ? process.argv[idx + 1] : null;",
          "};",
          "const openedFlag = arg('--opened-flag');",
          "const exitFlag = arg('--exit-flag');",
          "const waitForExit = () => new Promise<boolean>((done) => {",
          "  const poll = () => {",
          "    if (!exitFlag || existsSync(exitFlag)) { done(true); return; }",
          "    setTimeout(poll, 25);",
          "  };",
          "  poll();",
          "});",
          "await openBrowser({",
          "  siteUrl: 'http://127.0.0.1:46300',",
          "  browserDir: 'E:\\\\unused-browser',",
          "  signInPagePath: 'E:\\\\unused-sign-in.html',",
          "  edgeExe: 'C:\\\\Edge\\\\msedge.exe',",
          "  ownerExists: true,",
          "  createLink: async () => 'http://127.0.0.1:46300/auth/callback?token=test',",
          "  startBeacon: async () => ({ url: 'http://127.0.0.1:46301/beacon', loaded: waitForExit() }),",
          "  writePrivateFile: async () => {},",
          "  removeFile: () => {},",
          "  ensureBrowserDir: () => {},",
          "  spawnBrowser: () => { if (openedFlag) writeFileSync(openedFlag, '1', 'utf8'); },",
          "  log: () => {},",
          "});",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(srcDir, "run.mjs"),
        [
          "import { spawnSync } from 'node:child_process';",
          "import { dirname } from 'node:path';",
          "import { fileURLToPath } from 'node:url';",
          `import { childEnv, layout } from ${JSON.stringify(realRunUrl)};`,
          "const paths = layout(dirname(fileURLToPath(import.meta.url)));",
          "const env = childEnv(paths, process.env);",
          `const r = spawnSync(process.execPath, ['--import', ${JSON.stringify(loader)}, ${JSON.stringify(runnerTs)}, ...process.argv.slice(2)], { env, stdio: 'inherit', windowsHide: true });`,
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
        "def list_wins(pid):",
        "    found = []",
        "    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)",
        "    def visit(hwnd, _):",
        "        owner = wintypes.DWORD()",
        "        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))",
        "        if owner.value == pid and user32.IsWindowVisible(hwnd):",
        "            c = ctypes.create_unicode_buffer(256)",
        "            user32.GetClassNameW(hwnd, c, len(c))",
        "            found.append((int(hwnd), c.value))",
        "        return True",
        "    user32.EnumWindows(visit, 0)",
        "    return found",
        "def status_wins(pid):",
        "    return [h for h, c in list_wins(pid) if c == 'MellodifAIStatusWindow']",
        "def wait_open(pid, timeout=3.0):",
        "    deadline = time.monotonic() + timeout",
        "    while time.monotonic() < deadline:",
        "        if status_wins(pid): return True",
        "        time.sleep(0.03)",
        "    return False",
        "def wait_closed(pid, timeout=2.5):",
        "    t0 = time.monotonic()",
        "    deadline = t0 + timeout",
        "    while time.monotonic() < deadline:",
        "        if not status_wins(pid): return time.monotonic() - t0",
        "        time.sleep(0.03)",
        "    return None",
        "exe, install_dir = sys.argv[1], Path(sys.argv[2])",
        "opened_flag = install_dir / 'browser-opened.flag'",
        "exit_flag = install_dir / 'exit.flag'",
        "p = subprocess.Popen([exe, 'start', '--opened-flag', str(opened_flag), '--exit-flag', str(exit_flag)])",
        "res = {}",
        "try:",
        "    res['statusOpened'] = wait_open(p.pid)",
        "    deadline = time.monotonic() + 10.0",
        "    while not opened_flag.exists() and p.poll() is None and time.monotonic() < deadline:",
        "        if any(c == '#32770' for _, c in list_wins(p.pid)):",
        "            break",
        "        time.sleep(0.03)",
        "    res['browserOpened'] = opened_flag.exists()",
        "    res['closedAfterOpenS'] = wait_closed(p.pid, 2.5) if res['browserOpened'] else None",
        "    res['stillRunningAfterClose'] = (p.poll() is None)",
        "finally:",
        "    exit_flag.write_text('1', encoding='utf-8')",
        "    for h, c in list_wins(p.pid):",
        "        if c == '#32770':",
        "            user32.PostMessageW(h, WM_CLOSE, 0, 0)",
        "    try:",
        "        res['exitCode'] = p.wait(timeout=10)",
        "    except subprocess.TimeoutExpired:",
        "        p.kill()",
        "        p.wait(timeout=5)",
        "        res['exitCode'] = -1",
        "print(json.dumps(res))",
      ].join("\n");

      const out = JSON.parse(
        execFileSync(
          "python",
          ["-B", "-c", inspectScript, launcherExe, install],
          { encoding: "utf8", windowsHide: true },
        ),
      );
      const logPath = join(install, "data", "logs", "launcher.log");
      const diag = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
      expect(out.statusOpened, diag).toBe(true);
      expect(out.browserOpened, diag).toBe(true);
      expect(out.closedAfterOpenS, diag).not.toBeNull();
      expect(out.closedAfterOpenS, diag).toBeLessThan(2.5);
      expect(out.stillRunningAfterClose, diag).toBe(true);
      expect(out.exitCode, diag).toBe(0);
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  });

  it("lists complete before-restore backups in newest-first order and excludes incomplete folders (Finding 6)", () => {
    const backupsDir = mkdtempSync(join(tmpdir(), "mdf-backups-list-"));
    try {
      const older = backupFolder(
        backupsDir,
        new Date("2026-12-01T14:00:00.000Z"),
        "desktop",
      );
      const safetyOk = backupFolder(
        backupsDir,
        new Date("2026-12-01T15:00:00.000Z"),
        "before-restore",
      );
      const safetyPartial = backupFolder(
        backupsDir,
        new Date("2026-12-01T16:00:00.000Z"),
        "before-restore",
      );
      mkdirSync(older, { recursive: true });
      mkdirSync(safetyOk, { recursive: true });
      mkdirSync(safetyPartial, { recursive: true });
      writeFileSync(join(older, "manifest.json"), "{}");
      writeFileSync(join(safetyOk, "manifest.json"), "{}");
      // safetyPartial failed halfway: has db.dump but no manifest.json.
      writeFileSync(join(safetyPartial, "db.dump"), "partial");

      expect(isBackupFolder(safetyOk.split(/[\\/]/u).at(-1) ?? "")).toBe(true);
      expect(MSG.restoreSafety(safetyOk)).toContain(safetyOk);
      expect(listRestorableBackups(backupsDir)).toEqual([
        "2026-12-01T15-00-00-000Z-before-restore",
        "2026-12-01T14-00-00-000Z-desktop",
      ]);
    } finally {
      rmSync(backupsDir, { recursive: true, force: true });
    }
  });
});

const webRequire = createRequire(join(repo, "apps/web/package.json"));
it.each([
  [1920, 1080, 1, 1440, 900],
  [1920, 1080, 1.25, 1440, 832],
  [1920, 1080, 1.5, 1280, 694],
  [1280, 720, 1, 1280, 680],
])(
  "opens a fresh %i x %i display at scale %f within its work area",
  async (w, h, scale, width, height) => {
    const { chromium } = webRequire("@playwright/test");
    const profile = mkdtempSync(join(tmpdir(), "edge-work-area-"));
    try {
      const area = {
        left: 0,
        top: 0,
        width: w / scale,
        height: (h - 40) / scale,
      };
      const args = appWindowArgs("about:blank", profile, [area]).filter(
        (arg) => !arg.startsWith("--user-data-dir="),
      );
      const browser = await chromium.launchPersistentContext(profile, {
        channel: "chromium",
        viewport: null,
        args: [
          ...args,
          "--screen-info={" +
            w +
            "x" +
            h +
            " workAreaBottom=40 devicePixelRatio=" +
            scale +
            "}",
        ],
      });
      try {
        const session = await browser.newCDPSession(
          browser.pages()[0] ?? (await browser.newPage()),
        );
        const { bounds } = await session.send("Browser.getWindowForTarget");
        expect([bounds.width, bounds.height]).toEqual([width, height]);
      } finally {
        await browser.close();
      }
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
  },
);

it("restores only the sign-in app bounds through openBrowser", async () => {
  const { openBrowser } = await import("../desktop.js");
  const profile = fixture();
  mkdirSync(join(profile, "Default"));
  const prefs = join(profile, "Default", "Preferences");
  const page = join(profile, "run.v1", "sign-in.html");
  const bounds = { left: 200, top: 100, right: 1300, bottom: 800 };
  const key = ("_" + pathToFileURL(page).pathname).split(".");
  const saved = (rect: typeof bounds) =>
    key.reduceRight<object>((value, part) => ({ [part]: value }), rect);
  const probe = vi.fn(async (command: string, args: string[]) => {
    expect(command.endsWith("MellodifAI.exe")).toBe(true);
    expect(args).toEqual(["work-areas"]);
    return {
      code: 0,
      stdout: "0 -1280 0 1280 720\r\n1 0 0 1366 768\r\n",
      stderr: "",
    };
  });
  async function launch(placement: object, edgeExe: string | null = "edge") {
    writeFileSync(
      prefs,
      JSON.stringify({
        browser: { window_placement: bounds, app_window_placement: placement },
      }),
    );
    let args: string[] = [];
    await openBrowser({
      browserDir: profile,
      edgeExe,
      signInPagePath: page,
      runDisplayProbe: probe,
      createLink: async () => "https://example.test/",
      ownerExists: true,
      startBeacon: async () => ({
        url: "http://localhost/beacon",
        loaded: Promise.resolve(true),
      }),
      writePrivateFile: async () => {},
      removeFile: () => {},
      ensureBrowserDir: () => {},
      spawnBrowser: (_, flags) => {
        args = flags;
      },
      log: () => {},
    });
    return args.filter((arg) => arg.startsWith("--window-"));
  }
  expect(await launch(saved(bounds))).toEqual([
    "--window-position=200,68",
    "--window-size=1100,700",
  ]);
  expect(await launch({ other: bounds })).toEqual([
    "--window-position=0,0",
    "--window-size=1366,768",
  ]);
  expect(await launch(saved({ ...bounds, right: 10 }))).toEqual([
    "--window-position=0,0",
    "--window-size=1366,768",
  ]);
  expect(
    await launch(saved({ left: -1200, top: 10, right: -200, bottom: 610 })),
  ).toEqual(["--window-position=-1200,10", "--window-size=1000,600"]);
  expect(
    await launch(saved({ left: 7000, top: 5100, right: 8100, bottom: 5800 })),
  ).toEqual(["--window-position=266,68", "--window-size=1100,700"]);
  probe.mockClear();
  await launch({}, null);
  expect(probe.mock.calls.length).toBe(0);
});

it("disables translation in the dedicated Edge session", () => {
  const flags = appWindowArgs("about:blank", "profile")
    .find((arg) => arg.startsWith("--disable-features="))
    ?.split("=")[1]
    ?.split(",");
  expect(flags).toContain("Translate");
  expect(flags).toContain("msEdgeTranslate");
});
