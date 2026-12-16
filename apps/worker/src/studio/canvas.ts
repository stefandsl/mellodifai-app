import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { mediaTool } from "@mellodifai/shared/media-tools";
import {
  type MotionFile,
  type MotionRecipe,
  motionRecipe,
} from "@mellodifai/shared/studio-motion";
import { chromium, type Page } from "playwright-core";
import { z } from "zod";

const digest = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const origin = "https://motion.invalid";
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".otf": "font/otf",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};
export function allowedAsset(path: string, language: string) {
  if (
    !/^[A-Z]{2}[0-9]?$/u.test(language) ||
    path.includes("..") ||
    !/^[-A-Za-z0-9_./]+$/u.test(path)
  )
    return false;
  const name = path.split("/").at(-1) ?? "";
  return (
    [
      "motore/index.html",
      "motore/main.js",
      "motore/engine.js",
      "motore/bot.js",
      "motore/kit.js",
      `motore/lang/${language.toLowerCase()}.js`,
      `motore/lang/${language.slice(0, 2).toLowerCase()}.js`,
      `${language}/lines.json`,
      `${language}/beats.json`,
    ].includes(path) ||
    (path === `motore/fonts/${name}` && /\.(ttf|woff2|otf)$/iu.test(name)) ||
    ([
      `motore/assets/stickers/${name}`,
      `${language}/stickers/${name}`,
    ].includes(path) &&
      /\.(png|webp|jpg)$/iu.test(name))
  );
}

async function material(path: string, root?: string) {
  if (!isAbsolute(path) || /^[/\\]{2}/u.test(path))
    throw new Error("Local assets required");
  const actual = await realpath(path);
  const rel = root ? relative(root, actual) : "";
  if (isAbsolute(rel) || rel.startsWith("..") || /^[/\\]{2}/u.test(actual))
    throw new Error("Asset outside local template");
  const info = await stat(actual);
  if (!info.isFile() || !info.size || info.size > 256 * 1024 * 1024)
    throw new Error("Invalid motion asset");
  const bytes = await readFile(actual);
  const file: MotionFile = {
    path: actual,
    size: info.size,
    modified: info.mtimeMs,
    hash: digest(bytes),
  };
  return { bytes, file };
}
export function recipeId(recipe: Omit<MotionRecipe, "id">) {
  const files = Object.keys(recipe.assets)
    .sort()
    .map((key) => [key, recipe.assets[key]?.hash]);
  return digest(
    JSON.stringify([
      1,
      recipe.language,
      recipe.duration,
      recipe.gain,
      recipe.audio.hash,
      files,
    ]),
  );
}

export async function verifyMotion(recipe: MotionRecipe) {
  if (recipe.id !== recipeId(recipe)) throw new Error("Invalid motion recipe");
  const { file } = await material(recipe.audio.path);
  if (file.hash !== recipe.audio.hash) throw new Error("Recording changed");
  const files = new Map<string, Buffer>();
  for (const [path, input] of Object.entries(recipe.assets)) {
    if (!allowedAsset(path, recipe.language))
      throw new Error("Unsupported template asset");
    const { bytes, file } = await material(input.path);
    if (file.hash !== input.hash) throw new Error("Template changed");
    files.set(path, bytes);
  }
  return files;
}

const cardSchema = z
  .array(
    z.object({
      start: z.number(),
      end: z.number(),
      line: z.number().int().nonnegative().optional(),
      from: z.number().int().nonnegative().optional(),
      label: z.string().max(800),
      words: z
        .array(z.object({ text: z.string().max(300), time: z.number() }))
        .max(150),
    }),
  )
  .min(1)
  .max(2000);
export type MotionCard = z.infer<typeof cardSchema>[number];
type CanvasWindow = Window & {
  __ready?: boolean;
  __dur: number;
  __canvas: HTMLCanvasElement;
  renderAt: (t: number) => unknown;
};
export async function inspectCanvas(page: Page) {
  const result = await page.evaluate(async () => {
    // Read the engine's resolved timings, never parse or run its scripts in Node.
    const source = "./engine.js";
    const { S } = await import(source);
    type Token = { txt?: string; t: number; deco?: boolean; skip?: boolean };
    type Card = {
      line?: number;
      from?: number;
      t0: number;
      t1: number;
      name?: string;
      text?: string;
      toks?: Token[];
    };
    return (S.cards as Card[]).map((c) => ({
      start: c.t0,
      end: c.t1,
      line: c.line,
      from: c.from,
      label: String(c.name || c.text || ""),
      words: (c.toks ?? [])
        .filter((t) => !t.deco && !t.skip && t.txt)
        .map((t) => ({ text: String(t.txt), time: t.t })),
    }));
  });
  return cardSchema.parse(result);
}
export async function frameAt(page: Page, time: number, quality = 0.95) {
  const base64 = await page.evaluate(
    async ({ t, q }) => {
      const target = window as unknown as CanvasWindow;
      await target.renderAt(t);
      return target.__canvas.toDataURL("image/jpeg", q).split(",")[1];
    },
    { t: time, q: quality },
  );
  if (!base64 || base64.length > 24_000_000) throw new Error("Invalid frame");
  return Buffer.from(base64, "base64");
}

type Access = {
  language: string;
  width: number;
  height: number;
  load: (path: string) => Promise<Buffer>;
  signal?: AbortSignal;
};
export async function withCanvas<T>(
  { language, width, height, load, signal }: Access,
  draw: (page: Page, duration: number) => Promise<T>,
) {
  signal?.throwIfAborted();
  const env: Record<string, string> = {};
  for (const name of [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "PATH",
    "HOME",
  ]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  if (env.TEMP) env.LOCALAPPDATA = env.TEMP;
  const browser = await chromium.launch({
    executablePath: mediaTool("chrome-headless-shell"),
    chromiumSandbox: true,
    env,
    headless: true,
  });
  const stop = () => {
    void browser.close().catch(() => {});
  };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    signal?.throwIfAborted();
    const context = await browser.newContext({
      viewport: { width, height },
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    await context.routeWebSocket("**/*", (route) => route.close());
    let refused = false;
    await context.route("**/*", async (route) => {
      try {
        const url = new URL(route.request().url());
        const path = url.pathname.slice(1);
        const type = types[extname(path).toLowerCase()];
        if (
          url.origin !== origin ||
          !allowedAsset(path, language) ||
          !type ||
          route.request().method() !== "GET"
        )
          throw Error();
        const body = await load(path);
        await route.fulfill({
          body,
          contentType: type,
          headers: {
            "Content-Security-Policy":
              "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; font-src 'self'; img-src 'self' data:; frame-src 'none'; base-uri 'none'; form-action 'none'",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch {
        refused = true;
        await route.abort().catch(() => {});
      }
    });
    const page = await context.newPage();
    const failure = new Promise<never>((_, reject) => {
      page.once("pageerror", () =>
        reject(new Error("Motion template failed to load")),
      );
    });
    await Promise.race([
      failure,
      (async () => {
        await page.goto(
          `${origin}/motore/index.html?l=${language}&w=${width}&h=${height}`,
          { waitUntil: "domcontentloaded" },
        );
        await page.waitForFunction(
          () => (window as unknown as CanvasWindow).__ready === true,
          null,
          { timeout: 45_000 },
        );
      })(),
    ]);
    const duration = await page.evaluate(
      () => (window as unknown as CanvasWindow).__dur,
    );
    if (refused || !Number.isFinite(duration) || duration <= 0)
      throw new Error("Failed to load local template");
    const result = await draw(page, duration);
    if (refused) throw new Error("Missing template dependency");
    return result;
  } finally {
    signal?.removeEventListener("abort", stop);
    await browser.close().catch(() => {});
  }
}

// Only run by the local import command. The worker can subsequently load only these
// exact file bytes, with no network server and no access to the owner's browser profile.
export async function scanMotion(
  folder: string,
  language: string,
  gain: number,
) {
  const root = await realpath(folder);
  if (!/^[A-Z]{2}[0-9]?$/u.test(language))
    throw new Error("Invalid language package");
  const assets: Record<string, MotionFile> = {};
  const { file: audio } = await material(
    resolve(root, language, "song.wav"),
    root,
  );
  const { cards, duration } = await withCanvas(
    {
      language,
      width: 3840,
      height: 2160,
      load: async (path) => {
        const { file, bytes } = await material(resolve(root, path), root);
        assets[path] = file;
        return bytes;
      },
    },
    async (page, duration) => ({ cards: await inspectCanvas(page), duration }),
  );
  const fields = { language, gain, assets, audio, duration };
  const recipe = motionRecipe.parse({ ...fields, id: recipeId(fields) });
  return { recipe, cards };
}
