import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { loadChangelogEntries } from "./site-study/changelog-data.mjs";

const SCRIPT_DIR = import.meta.dirname;
const WEB_DIR = path.resolve(SCRIPT_DIR, "..");
const REPO_ROOT = path.resolve(WEB_DIR, "../..");
const OUT_DIR = path.join(WEB_DIR, ".next", "site-static");

export const EXPECTED_STATIC_PAGES = [
  "home-en.html",
  "home-it.html",
  "pricing-en.html",
  "pricing-it.html",
  "privacy-en.html",
  "privacy-it.html",
  "terms-en.html",
  "terms-it.html",
  "desktop-en.html",
  "desktop-it.html",
  "changelog-en.html",
  "changelog-it.html",
  "learn-en.html",
  "learn-it.html",
  "agents-claude-en.html",
  "agents-claude-it.html",
  "agents-chatgpt-en.html",
  "agents-chatgpt-it.html",
  "agents-gemini-en.html",
  "agents-gemini-it.html",
  "agents-codex-en.html",
  "agents-codex-it.html",
  "agents-cursor-en.html",
  "agents-cursor-it.html",
  ...["login", "signup", "signup-open"].flatMap((page) =>
    ["it", "en"].map((lang) => `${page}-${lang}.html`),
  ),
  "public-not-found-en.html",
  "public-not-found-it.html",
  "not-found-en.html",
  "not-found-it.html",
  "recipes-canvas-en.html",
  "recipes-canvas-it.html",
  "recipes-grid-en.html",
  "recipes-grid-it.html",
  "recipes-canvas-24-en.html",
  "recipes-canvas-24-it.html",
  "recipes-grid-24-en.html",
  "recipes-grid-24-it.html",
];

export const EXPECTED_STATIC_ISLANDS = [
  "home",
  "pricing",
  "desktop",
  "recipes",
  "recipe-detail",
  "changelog",
  "agents",
  "learn",
  "auth",
  "document",
];

function listPublishedRecipeSlugs() {
  const recipesDir = path.join(REPO_ROOT, "content", "recipes");
  if (!fs.existsSync(recipesDir)) return [];
  const slugs = [];
  for (const entry of fs.readdirSync(recipesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const jsonPath = path.join(recipesDir, entry.name, "recipe.json");
    if (!fs.existsSync(jsonPath)) continue;
    const parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    if (parsed?.status === "published" && typeof parsed.slug === "string") {
      slugs.push(parsed.slug);
    }
  }
  return slugs.sort();
}

function contentHash(content) {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

function resolveEsbuild() {
  const cliPkg = fs.realpathSync(
    path.join(WEB_DIR, "node_modules/@astryxdesign/cli/package.json"),
  );
  return createRequire(cliPkg)("esbuild");
}

function makeAliasPlugin() {
  return {
    name: "web-aliases",
    setup(build) {
      build.onResolve({ filter: /^@\// }, (args) => {
        const rel = args.path.slice(2);
        const base = path.join(WEB_DIR, rel);
        for (const ext of [
          "",
          ".tsx",
          ".ts",
          ".mjs",
          ".js",
          "/index.tsx",
          "/index.ts",
        ]) {
          const full = base + ext;
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            return { path: full };
          }
        }
        return null;
      });
      build.onResolve({ filter: /^@mellodifai\/shared(\/.*)?$/ }, (args) => {
        const sub = args.path.slice("@mellodifai/shared".length);
        const base = sub
          ? path.join(REPO_ROOT, "packages/shared/src", sub)
          : path.join(REPO_ROOT, "packages/shared/src/index");
        for (const ext of ["", ".ts", ".tsx", "/index.ts"]) {
          const full = base + ext;
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            return { path: full };
          }
        }
        return null;
      });
      build.onResolve({ filter: /^next\/image$/ }, () => ({
        path: "next-image-shim",
        namespace: "next-image-shim",
      }));
      build.onLoad({ filter: /.*/, namespace: "next-image-shim" }, () => ({
        contents: `
          import { jsx } from "react/jsx-runtime";
          export default function NextImageShim({
            src,
            alt,
            fill,
            unoptimized: _u,
            priority,
            fetchPriority,
            sizes,
            className,
            draggable,
            style,
            ...rest
          }) {
            const fillStyle = fill
              ? {
                  position: "absolute",
                  height: "100%",
                  width: "100%",
                  left: 0,
                  top: 0,
                  right: 0,
                  bottom: 0,
                  color: "transparent",
                  ...style,
                }
              : style;
            const isDataUri =
              typeof src === "string" && src.startsWith("data:");
            return jsx("img", {
              src,
              alt,
              sizes,
              className,
              draggable,
              decoding: isDataUri ? "sync" : "async",
              fetchPriority: isDataUri ? "high" : undefined,
              style: fillStyle,
              ...rest,
            });
          }
        `,
        loader: "js",
        resolveDir: WEB_DIR,
      }));
      build.onResolve({ filter: /\.css$/ }, () => ({
        path: "empty-css",
        namespace: "empty-css",
      }));
      build.onLoad({ filter: /.*/, namespace: "empty-css" }, () => ({
        contents: "",
        loader: "js",
        resolveDir: WEB_DIR,
      }));
    },
  };
}

function isNonEmptyFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

export function verifySiteStaticOutput(outDir = OUT_DIR) {
  const missing = [];
  const manifestPath = path.join(outDir, "manifest.json");
  if (!isNonEmptyFile(manifestPath)) {
    throw new Error(`build-site-static: missing manifest.json in ${outDir}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  const expectedPages = [
    ...EXPECTED_STATIC_PAGES,
    ...listPublishedRecipeSlugs().flatMap((slug) => [
      `try-${slug}-en.html`,
      `try-${slug}-it.html`,
      `recipe-${slug}-en.html`,
      `recipe-${slug}-it.html`,
    ]),
  ];

  for (const page of expectedPages) {
    if (!isNonEmptyFile(path.join(outDir, page))) {
      missing.push(page);
    }
  }

  if (
    typeof manifest.fontsFile !== "string" ||
    !/^fonts\.[0-9a-f]{12}\.css$/u.test(manifest.fontsFile) ||
    !isNonEmptyFile(path.join(outDir, manifest.fontsFile))
  ) {
    missing.push(manifest.fontsFile || "fonts.<hash>.css");
  }

  for (const base of EXPECTED_STATIC_ISLANDS) {
    const file = manifest.islandFiles?.[base];
    const pattern = new RegExp(`^${base}\\.[0-9a-f]{12}\\.js$`, "u");
    if (
      typeof file !== "string" ||
      !pattern.test(file) ||
      !isNonEmptyFile(path.join(outDir, "islands", file))
    ) {
      missing.push(`islands/${file || `${base}.<hash>.js`}`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `build-site-static: missing expected output in ${outDir}: ${missing.join(", ")}`,
    );
  }
  return manifest;
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function resolveRealPath(targetPath) {
  let current = path.resolve(targetPath);
  const missingSegments = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    missingSegments.unshift(path.basename(current));
    current = parent;
  }
  const realBase = fs.existsSync(current)
    ? fs.realpathSync.native(current)
    : current;
  return missingSegments.length > 0
    ? path.join(realBase, ...missingSegments)
    : realBase;
}

function hasGitTrackedFiles(repoRoot, targetDir) {
  if (!fs.existsSync(path.join(repoRoot, ".git"))) {
    return false;
  }
  const relPosix = path.relative(repoRoot, targetDir).split(path.sep).join("/");
  if (!relPosix || relPosix.startsWith("..")) {
    return false;
  }
  try {
    const out = execFileSync("git", ["ls-files", "--", relPosix], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return out.trim().length > 0;
  } catch (error) {
    if (
      error &&
      /** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT"
    ) {
      return false;
    }
    throw error;
  }
}

const OUTPUT_MARKER = ".site-static-output";

/**
 * Refuses an output folder that `buildSiteStatic()` must not empty: one outside the repo,
 * the repo or `apps/web` themselves (or any of their ancestors), anything in `.git` or
 * `node_modules`, any path with git-tracked files, and an existing non-empty folder without
 * the `.site-static-output` marker written by our build.
 * @param {string} outDir
 */
export function assertSafeOutDir(outDir) {
  const resolved = resolveRealPath(outDir);
  const repoRoot = resolveRealPath(REPO_ROOT);
  const webDir = resolveRealPath(WEB_DIR);
  if (!isInside(repoRoot, resolved)) {
    throw new Error(
      `build-site-static: refusing an output folder outside the repo: ${resolved}`,
    );
  }
  if (resolved === webDir || isInside(resolved, webDir)) {
    throw new Error(
      `build-site-static: refusing a dangerous output folder: ${resolved}`,
    );
  }
  const segments = path.relative(repoRoot, resolved).split(path.sep);
  if (segments.some((s) => s === ".git" || s === "node_modules")) {
    throw new Error(
      `build-site-static: refusing a dangerous output folder: ${resolved}`,
    );
  }
  if (hasGitTrackedFiles(repoRoot, resolved)) {
    throw new Error(
      `build-site-static: refusing to empty ${resolved}: it contains git-tracked files`,
    );
  }
  if (fs.existsSync(resolved)) {
    if (!fs.statSync(resolved).isDirectory()) {
      throw new Error(
        `build-site-static: refusing an output path that is not a folder: ${resolved}`,
      );
    }
    const entries = fs.readdirSync(resolved);
    if (entries.length > 0 && !entries.includes(OUTPUT_MARKER)) {
      throw new Error(
        `build-site-static: refusing to empty ${resolved}: it is not a previous static site build`,
      );
    }
  }
  return resolved;
}

/**
 * @param {string} [outDir]
 * @param {{ beforeVerify?: (outDir: string) => void }} [options] beforeVerify is a test seam
 *   that runs after every output is written and before the output check.
 */
export async function buildSiteStatic(outDir = OUT_DIR, options = {}) {
  const esbuild = resolveEsbuild();
  outDir = assertSafeOutDir(outDir);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, "islands"), { recursive: true });
  fs.writeFileSync(path.join(outDir, OUTPUT_MARKER), "", "utf8");

  // 1. Bundle the SSR prerenderer first so we can compute the hashed fonts.css URL
  //    before bundling the islands (shell embeds the hashed fonts stylesheet URL).
  //    The runner lives in apps/web so its bare imports resolve from apps/web/node_modules.
  const runnerPath = path.join(
    WEB_DIR,
    `.tmp-site-prerender-${process.pid}-${randomUUID().slice(0, 8)}.mjs`,
  );
  /** @type {Set<string>} repo-relative source files esbuild bundled, without node_modules */
  const sourceInputs = new Set();
  /** @param {{ metafile?: { inputs: Record<string, unknown> } }} result */
  const collectInputs = (result) => {
    for (const input of Object.keys(result.metafile?.inputs ?? {})) {
      // Plugin namespaces (next-image-shim:, empty-css:) are not files.
      if (/^[a-z][a-z-]+:/u.test(input) || input.includes("node_modules/")) {
        continue;
      }
      sourceInputs.add(input);
    }
  };
  const prerenderBuild = await esbuild.build({
    entryPoints: [path.join(WEB_DIR, "lib/site/render-static-entry.tsx")],
    outfile: runnerPath,
    absWorkingDir: REPO_ROOT,
    metafile: true,
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    packages: "external",
    plugins: [makeAliasPlugin()],
  });
  collectInputs(prerenderBuild);

  const prevWebDir = process.env.SITE_STATIC_WEB_DIR;
  process.env.SITE_STATIC_WEB_DIR = WEB_DIR;
  /** @type {Record<string, string>} */
  let pages;
  let fontsCss = "";
  let fontsFile = "";
  let fontsUrl = "";
  /** @type {{ home: string; pricing: string; desktop: string; recipes: string; "recipe-detail": string; changelog: string; agents: string; learn: string; auth: string; document: string }} */
  const islandFiles = {
    home: "",
    pricing: "",
    desktop: "",
    recipes: "",
    "recipe-detail": "",
    changelog: "",
    agents: "",
    learn: "",
    auth: "",
    document: "",
  };
  /** @type {{ home: string; pricing: string; desktop: string; recipes: string; "recipe-detail": string; changelog: string; agents: string; learn: string; auth: string; document: string }} */
  const islandUrls = {
    home: "",
    pricing: "",
    desktop: "",
    recipes: "",
    "recipe-detail": "",
    changelog: "",
    agents: "",
    learn: "",
    auth: "",
    document: "",
  };

  try {
    const mod = await import(
      `${pathToFileURL(runnerPath).href}?t=${Date.now()}`
    );

    fontsCss = mod.buildSiteFontsCss();
    const fontsHash = contentHash(fontsCss);
    fontsFile = `fonts.${fontsHash}.css`;
    fontsUrl = `/site/styles/${fontsFile}`;

    // 2. Bundle vanilla ES module islands with the hashed fonts URL injected,
    //    then emit content-hashed filenames for immutable caching.
    const islandsDir = path.join(WEB_DIR, "lib/site/islands");
    const islandEntries = EXPECTED_STATIC_ISLANDS.map((base) =>
      path.join(islandsDir, `${base}.ts`),
    );

    const islandBuild = await esbuild.build({
      entryPoints: islandEntries,
      outdir: path.join(outDir, "islands"),
      absWorkingDir: REPO_ROOT,
      metafile: true,
      bundle: true,
      minify: true,
      write: false,
      format: "esm",
      target: ["es2022"],
      platform: "browser",
      define: {
        __SITE_FONTS_URL__: JSON.stringify(fontsUrl),
      },
      plugins: [makeAliasPlugin()],
    });
    collectInputs(islandBuild);

    for (const outputFile of islandBuild.outputFiles) {
      const base =
        /** @type {"home" | "pricing" | "desktop" | "recipes" | "recipe-detail" | "changelog" | "agents" | "learn" | "auth" | "document"} */ (
          path.basename(outputFile.path, ".js")
        );
      const hash = contentHash(outputFile.contents);
      const hashedName = `${base}.${hash}.js`;
      fs.writeFileSync(
        path.join(outDir, "islands", hashedName),
        outputFile.contents,
      );
      islandFiles[base] = hashedName;
      islandUrls[base] = `/site/islands/${hashedName}`;
    }

    // 3. Load git-tag changelog entries at build time (never needs git at request time).
    const changelogEntries = loadChangelogEntries({ repoRoot: REPO_ROOT });

    // 4. Render all static HTML documents referencing the hashed URLs.
    // Embed display-sized covers for the auth fan and initially visible recipe cards.
    const coverDir = path.join(WEB_DIR, "public/site/recipes");
    const coverPreviews = Object.fromEntries(
      await Promise.all(
        fs
          .readdirSync(coverDir, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isDirectory() &&
              fs.existsSync(path.join(coverDir, entry.name, "cover.jpg")),
          )
          .map(async ({ name }) => {
            const image = await sharp(path.join(coverDir, name, "cover.jpg"))
              .resize({ width: 220, withoutEnlargement: true })
              .webp({ quality: 76 })
              .toBuffer();
            return [
              `/site/recipes/${name}/cover.jpg`,
              `data:image/webp;base64,${image.toString("base64")}`,
            ];
          }),
      ),
    );
    const authCovers = [
      "late-night-lofi",
      "indie-duet-take",
      "synthwave-chorus-cut",
      "piano-ballad-rework",
      "club-tempo-lift",
    ].map((name) => coverPreviews[`/site/recipes/${name}/cover.jpg`]);
    ({ pages } = mod.renderAllStaticPages(
      {
        fontsUrl,
        islandUrls,
        coverPreviews,
      },
      changelogEntries,
      authCovers,
    ));
  } finally {
    if (prevWebDir === undefined) delete process.env.SITE_STATIC_WEB_DIR;
    else process.env.SITE_STATIC_WEB_DIR = prevWebDir;
    fs.rmSync(runnerPath, { force: true });
  }

  for (const [name, html] of Object.entries(pages)) {
    fs.writeFileSync(path.join(outDir, name), html, "utf8");
  }
  fs.writeFileSync(path.join(outDir, fontsFile), fontsCss, "utf8");

  const manifest = {
    pages: Object.keys(pages),
    islands: EXPECTED_STATIC_ISLANDS.map((base) => islandFiles[base]),
    islandFiles,
    islandUrls,
    fontsFile,
    fontsUrl,
  };
  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf8",
  );

  options.beforeVerify?.(outDir);
  verifySiteStaticOutput(outDir);

  return {
    outDir,
    ...manifest,
    sourceInputs: [...sourceInputs].sort(),
  };
}

function isDirectCliInvocation() {
  if (!process.argv[1]) return false;
  try {
    return (
      fs.realpathSync(process.argv[1]) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  const targetDir = process.env.SITE_STATIC_OUT_DIR || OUT_DIR;
  const res = await buildSiteStatic(targetDir);
  console.log(
    `build-site-static: wrote ${res.pages.length} pages and ${res.islands.length} islands to ${res.outDir}`,
  );
}
