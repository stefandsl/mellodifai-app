import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  EXPECTED_STATIC_ISLANDS,
  EXPECTED_STATIC_PAGES,
} from "../scripts/build-site-static.mjs";

const webDir = resolve(import.meta.dirname, "..");

// A miniature checkout runs the unmodified build script, including its real
// path guards, bundler, content hashes, recipe discovery and output verifier.
export async function createStaticSiteFixture(root: string) {
  const web = join(root, "apps/web");
  const scripts = join(web, "scripts");
  const site = join(web, "lib/site");
  const changelog = join(root, "content/changelog");
  const recipe = join(root, "content/recipes/acoustic-voice-swap");
  for (const dir of [
    join(scripts, "site-study"),
    join(site, "islands"),
    join(web, "public/site/recipes"),
    changelog,
    recipe,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const file of [
    "build-site-static.mjs",
    "site-study/changelog-data.mjs",
  ]) {
    copyFileSync(join(webDir, "scripts", file), join(scripts, file));
  }
  symlinkSync(
    join(webDir, "node_modules"),
    join(web, "node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  );
  writeFileSync(
    join(changelog, "tags.json"),
    JSON.stringify([{ tag: "v1", isoDate: "2026-01-01" }]),
  );
  writeFileSync(
    join(recipe, "recipe.json"),
    JSON.stringify({ slug: "acoustic-voice-swap", status: "published" }),
  );
  for (const island of EXPECTED_STATIC_ISLANDS) {
    writeFileSync(
      join(site, "islands", `${island}.ts`),
      "export const fonts = __SITE_FONTS_URL__;",
    );
  }
  const pages = [
    ...EXPECTED_STATIC_PAGES,
    "recipe-acoustic-voice-swap-en.html",
    "recipe-acoustic-voice-swap-it.html",
    "try-acoustic-voice-swap-en.html",
    "try-acoustic-voice-swap-it.html",
  ];
  writeFileSync(
    join(site, "render-static-entry.tsx"),
    `export function buildSiteFontsCss() { return "@font-face{src:url(/site/fonts/fixture.woff2)}"; }
export function renderAllStaticPages() {
  const html = '<html><head><link rel="icon" href="/favicon.ico" sizes="64x64" type="image/x-icon"/></head></html>';
  return { pages: Object.fromEntries(${JSON.stringify(pages)}.map(name => [name, html])) };
}`,
  );
  const builder: typeof import("../scripts/build-site-static.mjs") =
    await import(
      /* @vite-ignore */ pathToFileURL(join(scripts, "build-site-static.mjs"))
        .href
    );
  return { scripts, ...builder };
}
