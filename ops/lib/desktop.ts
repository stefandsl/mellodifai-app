// Pure pieces of the Windows desktop app (docs/windows-app.md): paths, the env files the
// web app and worker read, process recognition, backups and the owner's messages.
// No processes here (only a loopback port probe), so all of it is unit tested.
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statfsSync,
  statSync,
  writeSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { dirname, join, resolve, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import { ENV_TABLE, runtimePath, stackDir } from "./envs.js";
import { loadManifest, requireArtifact } from "./native/artifacts.js";
import { redactServiceOutput } from "./native/diagnostics.js";
import { dataReserveBytes } from "./native/logs.js";
import { databaseUrl } from "./pg.js";
import { writePrivate } from "./private-file.js";
import type { RolePasswords } from "./roles.js";
import { runtimeRoot } from "./runtime.js";
import { resolveWorkerId } from "./worker-id.js";

export const DESKTOP = ENV_TABLE.desktop;
export const SITE_URL = DESKTOP.siteUrl;
export const WEB_HOST = "127.0.0.1";
export const WEB_PORT = Number(new URL(SITE_URL).port);
export const API_URL = `http://127.0.0.1:${DESKTOP.ports.api}`;

export function desktopPaths(root = runtimeRoot()) {
  const base = runtimePath(root, "desktop");
  const stack = stackDir("desktop");
  return {
    root: base,
    stack,
    logs: join(base, "logs"),
    run: join(base, "run"),
    backups: join(base, "backups"),
    config: join(base, "config"),
    // The owner's provider keys (kie, OpenRouter...). Filled by the owner, never generated.
    workerKeys: join(base, "config", "worker.env"),
    owner: join(base, "config", "owner.json"),
    webEnv: join(stack, "web.env"),
    workerEnv: join(stack, "worker.env"),
    state: join(base, "run", "desktop-state.json"),
    // The app window's own browser profile: its sign-in cookie stays with the app.
    browser: join(base, "browser"),
  };
}

/** The engine folder of the live site on the owner's PC (the worker's built-in default): its
 * publish\ folder holds production's YouTube token. The desktop app never runs there. */
export const PRODUCTION_ENGINE_ROOTS = [
  "C:\\Users\\Asus\\Documents\\suno-remake",
];

/** The folder with every junction and link resolved, also when it does not exist yet (its
 * deepest existing parent is resolved and the rest appended). */
export function realFolder(dir: string): string {
  let head = resolve(dir);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync.native(head), ...rest.reverse());
    } catch {
      const up = dirname(head);
      if (up === head) return resolve(dir);
      rest.push(head.slice(up.length).replace(/^[\\/]/u, ""));
      head = up;
    }
  }
}

const folderKey = (path: string) =>
  realFolder(path)
    .replace(/[\\/]+$/u, "")
    .toLowerCase();

/** The engine files shipped inside the installed app folder (tools/kie.mjs, versions/{it,en}). */
export function shippedEngineRoot(appDir: string): string {
  return join(appDir, "apps", "worker", "engine");
}

/**
 * Where the worker's engines run and whether it may publish. By default the engine folder is
 * the shipped copy inside `<app>\apps\worker\engine` (so drafting, Suno via kie, and balance
 * checks work on a fresh install as soon as keys are added) and publishing is off. The owner
 * can point at his own engine copy in his keys file with
 * MELLODIFAI_ENGINE_ROOT=<his own engine copy, with his own YouTube credentials> and
 * MELLODIFAI_PUBLISHING=on. Refused, after resolving junctions and in any letter case: any
 * folder on C: and production's engine folder or a folder inside it.
 */
export function engineSettings(
  keys: Record<string, string>,
  appDir: string,
  productionRoots: readonly string[] = PRODUCTION_ENGINE_ROOTS,
): { MELLODIFAI_ENGINE_ROOT: string; WORKER_PUBLISHING: "on" | "off" } {
  const chosen = keys.MELLODIFAI_ENGINE_ROOT?.trim();
  let own: string | null = null;
  if (chosen) {
    const real = folderKey(chosen);
    const production = productionRoots.some((root) => {
      const prod = folderKey(root);
      return real === prod || real.startsWith(`${prod}\\`);
    });
    if (!production && !real.startsWith("c:")) own = resolve(chosen);
  }
  return {
    MELLODIFAI_ENGINE_ROOT: own ?? shippedEngineRoot(appDir),
    WORKER_PUBLISHING:
      own && keys.MELLODIFAI_PUBLISHING?.trim().toLowerCase() === "on"
        ? "on"
        : "off",
  };
}

/** True when the owner selected a valid custom engine folder instead of the shipped engine. */
export function usesCustomEngineFolder(
  keys: Record<string, string>,
  appDir: string,
  productionRoots: readonly string[] = PRODUCTION_ENGINE_ROOTS,
): boolean {
  const settings = engineSettings(keys, appDir, productionRoots);
  return (
    folderKey(settings.MELLODIFAI_ENGINE_ROOT) !==
    folderKey(shippedEngineRoot(appDir))
  );
}

/**
 * What every process of the app starts from: the parent's variables without another stack's
 * keys, without RUNNER_TEMP (it would replace the runtime root) or WORKER_FAKE (fake engines),
 * and without any spelling of a
 * name set here (Windows names ignore case), then the app's own root and temp folder.
 */
export function desktopBaseEnv(
  parent: NodeJS.ProcessEnv,
  root: string,
): NodeJS.ProcessEnv {
  const temp = join(root, "tmp");
  const own: Record<string, string> = {
    MELLODIFAI_ROOT: root,
    MELLODIFAI_RUNTIME: "native",
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  const names = new Set(Object.keys(own).map((name) => name.toUpperCase()));
  const env: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(parent))
    if (
      !/^(SUPABASE_|NEXT_PUBLIC_|MDF_|TEST_|SITE_URL$|E2E_|RUNNER_TEMP$|WORKER_FAKE$|MELLODIFAI_TRUSTED_PROXY$|MELLODIFAI_LAUNCHER_READY_PIPE$)/i.test(
        name,
      ) &&
      !names.has(name.toUpperCase())
    )
      env[name] = value;
  return { ...env, ...own } as NodeJS.ProcessEnv;
}

export function desktopMediaEnv(root: string) {
  const manifest = loadManifest();
  const options = {
    manifest,
    cache: process.env.MELLODIFAI_NATIVE_CACHE ?? join(root, "cache/native"),
    platform: "win32-x64",
  };
  const entry = (id: string) => {
    try {
      return requireArtifact(id, options).entry;
    } catch {
      return "";
    }
  };
  const ffmpeg = entry("ffmpeg");
  return {
    REMOTION_BROWSER: entry("chrome-headless-shell"),
    MDF_FFMPEG: ffmpeg,
    MDF_FFPROBE: ffmpeg ? join(dirname(ffmpeg), "ffprobe.exe") : "",
    MDF_YTDLP: entry("yt-dlp"),
  };
}

/**
 * The worker's own settings. Its workspaces copy fonts from MELLODIFAI_FONTS (default
 * `<data>\fonts`, which an install never has), so it gets the fonts the installer ships in
 * `<app>\fonts`; without them every song failed at its first stage with ENOENT. Its engine
 * folder and publishing switch come from engineSettings.
 */
export function workerSettings(
  app: string,
  paths: Pick<
    ReturnType<typeof desktopPaths>,
    "root" | "workerKeys" | "workerEnv"
  >,
  ownerId: string | undefined,
  engine: ReturnType<typeof engineSettings>,
): Record<string, string> {
  return {
    MDF_DESKTOP: "1",
    // This is the launcher fallback. loadSecrets takes the first nonblank ID from stack file, owner keys file, then launcher.
    WORKER_ID: resolveWorkerId(process.env.WORKER_ID, "desktop"),
    // The worker creates its own row, owned by the owner's account.
    ...(ownerId ? { WORKER_OWNER_ID: ownerId } : {}),
    // Later files win: the stack's own keys override anything in the owner's file.
    WORKER_ENV_FILES: [paths.workerKeys, paths.workerEnv].join(";"),
    MELLODIFAI_FONTS: join(app, "fonts"),
    ...engine,
    MDF_CUSTOM_ENGINE:
      folderKey(engine.MELLODIFAI_ENGINE_ROOT) !==
      folderKey(shippedEngineRoot(app))
        ? "1"
        : "0",
    // ComfyUI listens on one shared port and is production's: the desktop app has none.
    MELLODIFAI_LOCAL_ENGINES: "off",
    // The remake package reads its own variables; their defaults are production's folders.
    REMAKE_ENGINE_ROOT: engine.MELLODIFAI_ENGINE_ROOT,
    REMAKE_LABSE_PYTHON: join(
      paths.root,
      "venvs",
      "labse",
      "Scripts",
      "python.exe",
    ),
    REMAKE_PYTHON: "python",
    HF_HOME: join(paths.root, "cache", "hf"),
    // Video renders: temp frames and the Chrome the app names (render.mjs refuses a missing one).
    RENDER_TMP: join(paths.root, "render-tmp"),
    ...desktopMediaEnv(paths.root),
    REMAKE_STEMS_PYTHON: join(
      paths.root,
      "venvs",
      "stems",
      "Scripts",
      "python.exe",
    ),
  };
}

type Secrets = { anon: string; service: string };

/** Boolean-only flags the desktop web server needs: never passes any API key value. */
export function desktopWebEnvFlags(
  keys: Record<string, string>,
): Record<string, string> {
  const hasOpenRouter = Boolean(
    keys.LYRICS_OPENROUTER_KEY?.trim() || keys.OPENROUTER_API_KEY?.trim(),
  );
  const hasKie = Boolean(keys.KIE_API_KEY?.trim());
  return {
    MDF_DESKTOP: "1",
    MDF_KEY_OPENROUTER: hasOpenRouter ? "1" : "0",
    MDF_KEY_KIE: hasKie ? "1" : "0",
  };
}

/** What each process gets: the web app never sees the service key. */
export function desktopEnvValues(secrets: Secrets, passwords: RolePasswords) {
  return {
    web: {
      NEXT_PUBLIC_SUPABASE_URL: API_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: secrets.anon,
      SUPABASE_INTERNAL_URL: API_URL,
      SITE_URL,
      MDF_WEB_DATABASE_URL: databaseUrl(
        "mdf_web",
        passwords.mdf_web,
        DESKTOP.ports.db,
      ),
    },
    worker: {
      SUPABASE_URL: API_URL,
      SUPABASE_ANON_KEY: secrets.anon,
      SUPABASE_SERVICE_ROLE_KEY: secrets.service,
    },
  };
}

export function formatEnvFile(values: Record<string, string>): string {
  for (const [key, value] of Object.entries(values))
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || /[\r\n]/.test(value))
      throw new Error("Invalid env file entry");
  return `${Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")}\n`;
}

/** KEY=value lines; comments, blanks and malformed lines are skipped. */
export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!match?.[1] || raw.trimStart().startsWith("#")) continue;
    const value = match[2] ?? "";
    values[match[1]] = /^(".*"|'.*')$/.test(value) ? value.slice(1, -1) : value;
  }
  return values;
}

export async function writeDesktopEnv(
  secrets: Secrets,
  passwords: RolePasswords,
): Promise<string> {
  const paths = desktopPaths();
  const values = desktopEnvValues(secrets, passwords);
  await writePrivate(paths.webEnv, formatEnvFile(values.web));
  await writePrivate(paths.workerEnv, formatEnvFile(values.worker));
  return paths.webEnv;
}

/** Template for the owner's own keys; created once, never overwritten. */
export const WORKER_KEYS_TEMPLATE = `# MellodifAI: le tue chiavi per i servizi esterni (una per riga, NOME=valore).
# Questo file resta solo su questo PC. Dopo una modifica: Ferma MellodifAI, poi riaprilo.
# Your provider keys (one NAME=value per line). They never leave this PC.
#
# KIE_API_KEY=
# OPENROUTER_API_KEY=
#
# Motore e pubblicazione su YouTube: spenti finché non indichi il TUO motore, con le TUE
# credenziali YouTube (mai quello della produzione). Engine and publishing, off until set:
# MELLODIFAI_ENGINE_ROOT=E:\\cartella\\del\\tuo\\motore
# MELLODIFAI_PUBLISHING=on
`;

/** The public build inputs: a change means the web app must be rebuilt. */
export function buildStamp(version: string, web: Record<string, string>) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        version,
        url: web.NEXT_PUBLIC_SUPABASE_URL,
        anon: web.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        site: web.SITE_URL,
      }),
    )
    .digest("hex");
}

export type DesktopBuildStep = {
  name: "validate-recipes" | "next-build";
  args: string[];
};

/** File URL of the tsx ESM loader resolved from a workspace package.json.
 * Loading tsx in-process via `node --import` avoids the tsx CLI wrapper, which
 * spawns a second node.exe that gets its own visible console window on Windows. */
export function tsxLoaderUrl(packageJsonPath: string): string {
  return pathToFileURL(createRequire(packageJsonPath).resolve("tsx")).href;
}

/** Arguments for the detached desktop worker process (no tsx CLI wrapper). */
export function workerArgs(workerDir: string, tsxLoader: string): string[] {
  return [
    "--import",
    tsxLoader,
    join(workerDir, "src", "main.ts"),
    "--stack=desktop",
  ];
}

export function runSpawnOptions(cwd: string) {
  return {
    cwd,
    windowsHide: true as const,
  };
}

export function detachedSpawnOptions(
  cwd: string,
  env: NodeJS.ProcessEnv,
  fd: number,
) {
  return {
    cwd,
    env,
    detached: true as const,
    windowsHide: true as const,
    stdio: ["ignore", fd, fd] as ["ignore", number, number],
  };
}

export function buildStepSpawnOptions(cwd: string, env: NodeJS.ProcessEnv) {
  return {
    cwd,
    env,
    windowsHide: true as const,
    stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
  };
}

/**
 * The ordered Node commands desktop builds run in apps/web: recipe validation first (the same
 * script as apps/web/package.json's validate:recipes), then `next build`.
 */
export function desktopBuildSteps(paths: {
  tsxLoader: string;
  webDir: string;
  next: string;
}): DesktopBuildStep[] {
  return [
    {
      name: "validate-recipes",
      args: [
        "--import",
        paths.tsxLoader,
        join(paths.webDir, "scripts", "validate-recipes.ts"),
      ],
    },
    {
      name: "next-build",
      args: [paths.next, "build"],
    },
  ];
}

/**
 * Runs each desktop web build step in order and stops on the first non-zero exit code so a
 * broken recipe never reaches `next build`.
 */
export async function runDesktopBuild(
  steps: readonly DesktopBuildStep[],
  runStep: (step: DesktopBuildStep) => Promise<number>,
): Promise<number> {
  for (const step of steps) {
    const code = await runStep(step);
    if (code !== 0) return code;
  }
  return 0;
}

export type DesktopProcess = "web" | "worker";

/** True only for this install's own web or worker process. */
export function isDesktopProcess(
  kind: DesktopProcess,
  commandLine: string,
  appDir: string,
): boolean {
  const line = commandLine.replaceAll("/", "\\").toLowerCase();
  // The trailing separator keeps a sibling such as "app2" from matching "app".
  const app = `${resolve(appDir).replaceAll("/", "\\").toLowerCase()}\\`;
  if (!line.includes(app)) return false;
  if (kind === "web")
    return (
      line.includes("\\next\\dist\\bin\\next") &&
      line.includes(" start") &&
      line.includes(String(WEB_PORT))
    );
  return line.includes("\\apps\\worker\\src\\main.ts");
}

/** The ports of `ports` that accept a connection on 127.0.0.1 right now. */
export async function listeningPorts(ports: number[]): Promise<number[]> {
  const open = await Promise.all(
    ports.map(
      (port) =>
        new Promise<boolean>((done) => {
          const socket = connect({ host: WEB_HOST, port });
          socket.setTimeout(2000, () => {
            socket.destroy();
            done(false);
          });
          socket.once("connect", () => {
            socket.destroy();
            done(true);
          });
          socket.once("error", () => done(false));
        }),
    ),
  );
  return ports.filter((_, index) => open[index]);
}

export class StopFailed extends Error {}

/**
 * Stops the app window, worker and web, then the stack, and succeeds only when nothing of
 * the install listens any more: an uninstall deletes the data folder after this, which must
 * never happen under a running database.
 */
export async function stopEverything(steps: {
  closeWindow: () => Promise<void>;
  killWorker: () => Promise<void>;
  killWeb: () => Promise<void>;
  stopStack: () => Promise<void>;
  listening: () => Promise<number[]>;
  clearState: () => void;
}): Promise<void> {
  await steps.closeWindow();
  await steps.killWorker();
  await steps.killWeb();
  try {
    await steps.stopStack();
  } catch (error) {
    throw new StopFailed(`stack stop: ${(error as Error).message}`);
  }
  const left = await steps.listening();
  if (left.length) throw new StopFailed(`still listening: ${left.join(", ")}`);
  steps.clearState();
}

export function backupStamp(date = new Date()): string {
  return date.toISOString().replaceAll(/[:.]/g, "-");
}

/** "desktop" is the owner's own backup (kept until he deletes it); "before-restore" is the
 * safety copy saved right before a restore (also kept as a normal restorable entry);
 * "update" is the one every update takes before its migrations (only the newest UPDATE_BACKUPS
 * are kept). */
export type BackupKind = "desktop" | "update" | "before-restore";
export const UPDATE_BACKUPS = 3;

export function backupFolder(
  backups: string,
  date = new Date(),
  kind: BackupKind = "desktop",
): string {
  return join(backups, `${backupStamp(date)}-${kind}`);
}

export function isBackupFolder(name: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-(desktop|update|before-restore)$/.test(
    name,
  );
}

/** Restorable backup folders in newest-first order. Folders without manifest.json
 * (such as an interrupted or half-written safety copy) are excluded. */
export function listRestorableBackups(backupsDir: string): string[] {
  if (!existsSync(backupsDir)) return [];
  return readdirSync(backupsDir)
    .filter(
      (name) =>
        isBackupFolder(name) &&
        existsSync(join(backupsDir, name, "manifest.json")),
    )
    .sort()
    .reverse();
}

/** Deletes the update backups beyond the newest `keep`; the owner's own backups stay. */
export function pruneUpdateBackups(
  backups: string,
  keep = UPDATE_BACKUPS,
): string[] {
  if (!existsSync(backups)) return [];
  const old = readdirSync(backups)
    .filter((name) => isBackupFolder(name) && name.endsWith("-update"))
    .sort()
    .reverse()
    .slice(keep);
  for (const name of old)
    rmSync(join(backups, name), { recursive: true, force: true });
  return old;
}

/** Bytes under `dir` (files only; links are not followed). */
export function folderBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += folderBytes(path);
    else if (entry.isFile()) total += statSync(path).size;
  }
  return total;
}

const GIB = 1024 ** 3;
/** A backup copies the database and every stored file: it needs their size, a fifth more for
 * the dump's own overhead, and 1 GiB left over so the PC keeps working. */
export function backupBytesNeeded(dataBytes: number): number {
  return Math.ceil(dataBytes * 1.2) + GIB;
}

export function freeBytes(dir: string): number {
  const stats = statfsSync(dir);
  return Number(stats.bavail) * Number(stats.bsize);
}

export function validOwnerEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export type WorkArea = {
  width: number;
  height: number;
  left: number;
  top: number;
};

function savedAppBounds(
  profile: string,
  url: string,
): (WorkArea & { maximized: boolean }) | undefined {
  const page = new URL(url);
  if (page.protocol !== "file:") return undefined;
  try {
    let entry = JSON.parse(
      readFileSync(join(profile, "Default", "Preferences"), "utf8"),
    ).browser?.app_window_placement;
    // Chromium treats each dot in the app name as a preference dictionary separator.
    for (const part of (page.host + "_" + page.pathname).split(".")) {
      if (!entry || !Object.hasOwn(entry, part)) return undefined;
      entry = entry[part];
    }
    const { left, top, right, bottom } = entry;
    if (
      [left, top, right, bottom].every(Number.isSafeInteger) &&
      right > left &&
      bottom > top
    )
      return {
        left,
        top,
        width: right - left,
        height: bottom - top,
        maximized: entry.maximized === true,
      };
  } catch {
    // A new or unreadable profile uses the default size.
  }
  return undefined;
}

function launchBounds(
  profile: string,
  url: string,
  areas: readonly WorkArea[],
) {
  const primary = areas[0];
  const saved = savedAppBounds(profile, url);
  // Edge forces a normal window when either geometry switch accompanies this flag.
  if (saved?.maximized) return ["--start-maximized"];
  if (!primary) return [];
  // Pick the display containing the largest part of the window, or the primary
  // display when its old monitor has been disconnected.
  let area = primary;
  let largest = 0;
  if (saved) {
    for (const candidate of areas) {
      const overlap =
        Math.max(
          0,
          Math.min(candidate.left + candidate.width, saved.left + saved.width) -
            Math.max(candidate.left, saved.left),
        ) *
        Math.max(
          0,
          Math.min(candidate.top + candidate.height, saved.top + saved.height) -
            Math.max(candidate.top, saved.top),
        );
      if (overlap > largest) {
        area = candidate;
        largest = overlap;
      }
    }
  }
  const width = Math.min(saved?.width ?? 1440, Math.floor(area.width));
  const height = Math.min(saved?.height ?? 900, Math.floor(area.height));
  const left = Math.max(
    area.left,
    Math.min(saved?.left ?? area.left, area.left + area.width - width),
  );
  const top = Math.max(
    area.top,
    Math.min(saved?.top ?? area.top, area.top + area.height - height),
  );
  return [
    "--window-position=" + left + "," + top,
    "--window-size=" + width + "," + height,
  ];
}

/** Edge (part of Windows 11) as an app window: no tabs or address bar, its own profile
 * under the data folder, so the app's sign-in never mixes with the owner's browser. */
export function appWindowArgs(
  url: string,
  profile: string,
  workAreas: readonly WorkArea[] = [],
): string[] {
  return [
    `--app=${url}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    ...launchBounds(profile, url, workAreas),
    "--disable-features=Translate,msEdgeTranslate",
  ];
}

/**
 * The one-time sign-in link goes into a local page that the app window opens, never onto
 * Edge's command line, which every program on the PC can read. The page sends the window on
 * with location.replace, so the link is not kept in its history either.
 */
export function signInPage(link: string, beacon?: string): string {
  const url = new URL(link);
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("Sign-in link must be http(s)");
  // JSON is valid JavaScript; "<" escaped so a value cannot close the script element.
  const js = (value: string) =>
    JSON.stringify(value).replaceAll("<", "\\u003c");
  // The beacon tells the controller the window has read the page, which it then deletes.
  const loaded = beacon
    ? `try{navigator.sendBeacon(${js(new URL(beacon).href)})}catch(e){}`
    : "";
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>MellodifAI</title></head><body><script>${loaded}location.replace(${js(url.href)});</script></body></html>\n`;
}

/** What openBrowser writes and runs: the page with the link, and Edge's arguments naming
 * only the page's file. */
export function signInLaunch(
  link: string,
  page: string,
  profile: string,
  beacon?: string,
) {
  return {
    html: signInPage(link, beacon),
    args: appWindowArgs(pathToFileURL(page).href, profile),
  };
}

export type DesktopSignInErrorReason = "no-owner" | "link-failed";

/** Arguments for Windows' default browser handler, naming a URL or local file URL. */
export function defaultBrowserArgs(targetUrl: string): string[] {
  return ["url.dll,FileProtocolHandler", targetUrl];
}

/** Login URL carrying the real reason when the desktop launcher could not mint a link. */
export function desktopLoginErrorUrl(
  siteUrl: string,
  reason: DesktopSignInErrorReason,
): string {
  const url = new URL("/login", siteUrl);
  url.searchParams.set("desktop_error", reason);
  return url.href;
}

export type DesktopSignInResult =
  | { mode: "edge" | "default"; signedIn: true; reason: null }
  | {
      mode: "edge" | "default";
      signedIn: false;
      reason: DesktopSignInErrorReason;
    };

export const LAUNCHER_READY_PIPE_ENV = "MELLODIFAI_LAUNCHER_READY_PIPE";
export const LAUNCHER_READY_SIGNAL = "ready\n";

/**
 * Notifies the GUI launcher (MellodifAI.exe) over its named pipe that the app browser has
 * been opened, so the startup status window closes immediately instead of staying open while
 * node waits for the sign-in beacon. Never throws: if the pipe is absent or closed, the
 * launcher still closes its window when node exits.
 */
export function signalLauncherReady(
  pipePath: string | undefined,
  log?: (line: string) => void,
): boolean {
  const target = pipePath?.trim();
  if (!target) return false;
  let fd: number | undefined;
  try {
    fd = openSync(target, constants.O_WRONLY);
    writeSync(fd, LAUNCHER_READY_SIGNAL);
    return true;
  } catch (error) {
    log?.(
      `launcher ready signal failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

/**
 * Launches the desktop app in Edge (app window) or, when Edge is missing, in the default
 * browser. The one-time sign-in link always travels in a private local HTML file, never on
 * any browser command line. If no link can be minted, opens `/login?desktop_error=...` so
 * the login page shows the real cause instead of looping back to the shortcut.
 */
export async function launchDesktopSignIn(deps: {
  siteUrl: string;
  browserDir: string;
  workAreas?: () => readonly WorkArea[] | Promise<readonly WorkArea[]>;
  signInPagePath: string;
  edgeExe: string | null;
  ownerExists: boolean;
  createLink: () => Promise<string>;
  startBeacon: (
    timeoutMs: number,
  ) => Promise<{ url: string; loaded: Promise<boolean> }>;
  writePrivateFile: (path: string, content: string) => Promise<void>;
  removeFile: (path: string) => void;
  ensureBrowserDir: (path: string) => void;
  spawnBrowser: (command: string, args: string[]) => void;
  onBrowserOpened?: () => void;
  log: (line: string) => void;
  waitMs?: number;
}): Promise<DesktopSignInResult> {
  // Remove any private sign-in page left over from an earlier launch before proceeding.
  deps.removeFile(deps.signInPagePath);
  let link: string | null = null;
  let errorReason: DesktopSignInErrorReason | null = null;
  if (!deps.ownerExists) {
    errorReason = "no-owner";
    deps.log("owner.json missing; opening login with no-owner error");
  } else {
    try {
      link = await deps.createLink();
    } catch (error) {
      errorReason = "link-failed";
      deps.log(
        `sign-in link failed; opening login with error (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }

  const mode = deps.edgeExe ? "edge" : "default";
  const openTarget = async (targetUrl: string) => {
    if (deps.edgeExe) {
      deps.ensureBrowserDir(deps.browserDir);
      deps.spawnBrowser(
        deps.edgeExe,
        appWindowArgs(targetUrl, deps.browserDir, await deps.workAreas?.()),
      );
    } else {
      deps.spawnBrowser("rundll32.exe", defaultBrowserArgs(targetUrl));
    }
  };

  if (!link) {
    const reason = errorReason ?? "link-failed";
    await openTarget(desktopLoginErrorUrl(deps.siteUrl, reason));
    deps.onBrowserOpened?.();
    return { mode, signedIn: false, reason };
  }

  const waitMs = deps.waitMs ?? SIGN_IN_WAIT_MS;
  const beacon = await deps.startBeacon(waitMs).catch((error: unknown) => {
    deps.log(`sign-in check: ${String(error)}`);
    return null;
  });
  const html = signInPage(link, beacon?.url);
  await deps.writePrivateFile(deps.signInPagePath, html);
  await openTarget(pathToFileURL(deps.signInPagePath).href);
  deps.onBrowserOpened?.();
  // Delete the private page immediately once the browser's beacon confirms it was read.
  // Never delete it on a timer before the browser finishes cold-starting: if there is no
  // beacon (or it did not fire yet), leave the owner-only file until the next start/stop.
  if (beacon) {
    const loaded = await beacon.loaded;
    deps.log(
      loaded ? "sign-in page loaded" : "sign-in page not loaded within 60 s",
    );
    if (loaded) deps.removeFile(deps.signInPagePath);
  }
  return { mode, signedIn: true, reason: null };
}

/** Free ports of the app's own block 46300-46329 (web 46300, native services 46320-46329)
 * for the sign-in check, tried in order; and how long the console waits for it. */
export const SIGN_IN_PORTS = [46301, 46302, 46303, 46304, 46305] as const;
export const SIGN_IN_WAIT_MS = 60_000;

/**
 * A one-shot loopback listener the sign-in page reports to when the app window has loaded
 * it: `loaded` is true at that report, false at the deadline. Only a POST to its own random
 * path counts.
 */
export async function signInBeacon(
  timeoutMs: number,
  ports: readonly number[] = SIGN_IN_PORTS,
): Promise<{ url: string; loaded: Promise<boolean> }> {
  const path = `/${randomUUID()}`;
  let settle: (value: boolean) => void = () => {};
  const loaded = new Promise<boolean>((done) => {
    settle = done;
  });
  const server = createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.end();
    if (request.method === "POST" && request.url === path) settle(true);
  });
  let bound = false;
  for (const port of ports) {
    bound = await new Promise<boolean>((done) => {
      server.once("error", () => done(false));
      server.listen(port, WEB_HOST, () => done(true));
    });
    if (bound) break;
  }
  if (!bound) throw new Error("No free sign-in check port in 46301-46305");
  const timer = setTimeout(() => settle(false), timeoutMs);
  void loaded.then(() => {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as { port: number };
  return { url: `http://${WEB_HOST}:${port}${path}`, loaded };
}

/** True only for an Edge process of this install's app window (its own profile folder). */
export function isAppWindowProcess(
  commandLine: string,
  profile: string,
): boolean {
  const line = commandLine.replaceAll("/", "\\").toLowerCase();
  const dir = resolve(profile).replaceAll("/", "\\").toLowerCase();
  return (
    line.includes("msedge.exe") &&
    (line.includes(`--user-data-dir=${dir} `) ||
      line.endsWith(`--user-data-dir=${dir}`) ||
      line.includes(`--user-data-dir="${dir}"`))
  );
}

export function nativeInstallMessage(error: unknown): string {
  const diagnostic = redactServiceOutput(
    error instanceof Error ? error.message : String(error),
    process.env as Record<string, string>,
  );
  const detail =
    diagnostic.split(/\r?\n/, 1)[0]?.trim() || "Errore sconosciuto";
  if (/0xC0000135/i.test(diagnostic))
    return "Manca una DLL necessaria al database. Reinstalla MellodifAI con il programma di installazione aggiornato.";
  if (/spazio insufficiente/i.test(detail)) return detail;
  if (/ENOSPC|disk full|no space left/i.test(detail))
    return `Spazio insufficiente su ${win32.parse(runtimeRoot()).root}: libera almeno ${Math.ceil(dataReserveBytes() / 1024 ** 3)} GB per la riserva dei dati.`;
  if (
    /fetch failed|download failed|ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT/i.test(
      detail,
    )
  )
    return `Download non riuscito. Controlla la connessione a Internet. (${detail})`;
  if (/EADDRINUSE|port .*in use|excluded|reserved port/i.test(detail))
    return `Porta non disponibile: ${detail}`;
  return `Preparazione non riuscita: ${detail}`;
}

export const MSG = {
  notInstalled:
    "MellodifAI non è installato correttamente: esegui di nuovo il programma di installazione.",
  ports: (detail: string) =>
    `Windows ha riservato una porta che serve a MellodifAI. Riavvia il PC e riprova.\n(${detail})`,
  portBusy: (port: number) =>
    `La porta ${port} è usata da un altro programma. Chiudilo o riavvia il PC, poi riprova.`,
  components:
    "Preparo i componenti del database e gli strumenti multimediali (5-35 minuti alla prima preparazione, serve Internet)...",
  alreadyStarting:
    "MellodifAI si sta già avviando (per esempio all'accesso a Windows): aspetto che finisca...",
  startBusy:
    "MellodifAI si sta già avviando da troppo tempo. Riavvia il PC e riprova: i tuoi dati non sono stati toccati.",
  dbStarting: "Avvio il database...",
  dbFailed:
    "Il database non parte. Riprova tra un minuto; se non basta riavvia il PC. I tuoi dati non sono stati toccati.",
  building:
    "Preparo l'app (la prima volta e dopo un aggiornamento, qualche minuto)...",
  buildFailed: "Preparazione dell'app non riuscita.",
  owner: "Creo il tuo account...",
  webStarting: "Avvio l'app...",
  webFailed: "L'app non risponde.",
  workerStarting: "Avvio il motore che crea canzoni e video...",
  workerFailed:
    "Il motore delle canzoni si è fermato: l'app si apre lo stesso, ma non crea canzoni finché non lo sistemi.",
  workerKeys: (file: string) =>
    `Per creare canzoni servono le tue chiavi (kie, OpenRouter): aggiungile in ${file}`,
  opening: "Apro MellodifAI...",
  ready: "MellodifAI è pronto.",
  stopping: "Spengo MellodifAI...",
  stopped: "MellodifAI è spento. I tuoi dati sono al sicuro.",
  stopFailed:
    "MellodifAI non si è spento del tutto. Riavvia il PC e riprova: i tuoi dati non sono stati toccati.",
  backupStart: "Salvo un backup...",
  backupDone: (dir: string) => `Backup salvato in ${dir}`,
  backupFailed: "Backup non riuscito. I tuoi dati non sono stati toccati.",
  backupNoSpace: (needGb: number, freeGb: number) =>
    `Spazio insufficiente per il backup: servono ${needGb} GB, ne restano ${freeGb}. Libera spazio sul disco e riprova: i tuoi dati non sono stati toccati.`,
  restoreNone: (dir: string) => `Non ci sono backup in ${dir}`,
  restoreSafety: (dir: string) =>
    `Copia di sicurezza dello stato precedente salvata in ${dir}`,
  restoreDone: "Ripristino completato.",
  log: (file: string) => `Dettagli: ${file}`,
  unexpected: "Qualcosa è andato storto.",
};
