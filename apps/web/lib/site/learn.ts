import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { SiteLang } from "./copy";
import { getRecipeBySlug } from "./recipes";

export type GuideGroupId = "fundamentals" | "production";

export type GuideIconName =
  | "spark"
  | "sliders"
  | "volume"
  | "play"
  | "arrow"
  | "terminal"
  | "book";

export type GuideInline =
  | { type: "text"; text: string }
  | { type: "strong"; children: GuideInline[] }
  | { type: "em"; children: GuideInline[] }
  | { type: "code"; text: string }
  | { type: "link"; label: string; href: string };

export type GuideHeading = {
  id: string;
  level: 2 | 3;
  text: string;
};

export type GuideCardItem = {
  title: string;
  text: string;
};

export type GuideBlock =
  | {
      type: "heading";
      id: string;
      level: 2 | 3;
      text: string;
      inlines: GuideInline[];
    }
  | { type: "paragraph"; inlines: GuideInline[] }
  | { type: "list"; ordered: boolean; items: GuideInline[][] }
  | { type: "copy"; lang?: string; label?: string; text: string }
  | { type: "clip"; recipeSlug: string }
  | { type: "cards"; items: GuideCardItem[] };

export type GuideEntry = {
  slug: string;
  order: number;
  group: GuideGroupId;
  featured: boolean;
  icon: GuideIconName;
  title: Record<SiteLang, string>;
  summary: Record<SiteLang, string>;
  readTime: string;
  heroCover: string;
  heroAlt: Record<SiteLang, string>;
  contentLang: SiteLang;
  headings: GuideHeading[];
  blocks: GuideBlock[];
};

export type GuideNeighbors = {
  previous: GuideEntry | null;
  next: GuideEntry | null;
};

const SAFE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SAFE_URL_RE = /^(?:https?:\/\/|\/(?!\/)|#)/iu;
const VALID_GROUPS = new Set<GuideGroupId>(["fundamentals", "production"]);
const VALID_ICONS = new Set<GuideIconName>([
  "spark",
  "sliders",
  "volume",
  "play",
  "arrow",
  "terminal",
  "book",
]);

function findRepoRoot(): string {
  const cwd = process.cwd();
  const candidates: string[] = [
    resolve(/*turbopackIgnore: true*/ cwd),
    resolve(/*turbopackIgnore: true*/ cwd, "../.."),
  ];
  const metaDir =
    typeof import.meta.dirname === "string" ? import.meta.dirname : undefined;
  if (metaDir) {
    candidates.push(resolve(/*turbopackIgnore: true*/ metaDir, "../../../.."));
  }
  for (const dir of candidates) {
    if (
      existsSync(
        /*turbopackIgnore: true*/ join(
          /*turbopackIgnore: true*/ dir,
          "content",
          "learn",
        ),
      )
    ) {
      return dir;
    }
  }
  return candidates[1] ?? candidates[0] ?? cwd;
}

export function defaultLearnContentDir(): string {
  return join(/*turbopackIgnore: true*/ findRepoRoot(), "content", "learn");
}

/**
 * Validate a link target in guide Markdown. Rejects javascript:, data:, vbscript:,
 * protocol-relative URLs, and ASCII control characters.
 */
export function sanitizeGuideHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.includes("\\")) return null;
  for (let idx = 0; idx < trimmed.length; idx += 1) {
    const code = trimmed.charCodeAt(idx);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  if (!SAFE_URL_RE.test(trimmed)) return null;
  return trimmed;
}

/**
 * Convert heading text into a deterministic HTML-safe anchor id.
 */
export function headingToAnchorId(text: string): string {
  const cleaned = text
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return cleaned || "section";
}

function inlinePlainText(inlines: readonly GuideInline[]): string {
  return inlines
    .map((node) => {
      switch (node.type) {
        case "text":
        case "code":
          return node.text;
        case "link":
          return node.label;
        case "strong":
        case "em":
          return inlinePlainText(node.children);
        default:
          return "";
      }
    })
    .join("");
}

/**
 * Parse inline Markdown spans safely (code, links, strong, em).
 * Raw HTML tags are never parsed or emitted; angle brackets remain literal text.
 */
export function parseGuideInline(text: string): GuideInline[] {
  const out: GuideInline[] = [];
  let i = 0;

  const pushText = (chunk: string) => {
    if (!chunk) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === "text") prev.text += chunk;
    else out.push({ type: "text", text: chunk });
  };

  while (i < text.length) {
    if (text[i] === "\\" && i + 1 < text.length) {
      pushText(text[i + 1]);
      i += 2;
      continue;
    }

    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        out.push({ type: "code", text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (text[i] === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const rawHref = text.slice(closeBracket + 2, closeParen);
          const safeHref = sanitizeGuideHref(rawHref);
          if (safeHref) {
            out.push({ type: "link", label, href: safeHref });
          } else {
            pushText(label);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        out.push({
          type: "strong",
          children: parseGuideInline(text.slice(i + 2, end)),
        });
        i = end + 2;
        continue;
      }
    }

    if (text[i] === "*" && text[i + 1] && text[i + 1] !== " ") {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1 && text[end - 1] !== " ") {
        out.push({
          type: "em",
          children: parseGuideInline(text.slice(i + 1, end)),
        });
        i = end + 1;
        continue;
      }
    }

    pushText(text[i]);
    i += 1;
  }

  return out;
}

function parseFenceMeta(info: string): { lang?: string; label?: string } {
  const trimmed = info.trim();
  if (!trimmed) return {};
  const langMatch = /^([a-zA-Z0-9_-]+)/u.exec(trimmed);
  const lang = langMatch ? langMatch[1] : undefined;
  const labelMatch = /\blabel="([^"]+)"/u.exec(trimmed);
  const label = labelMatch ? labelMatch[1].trim() : undefined;
  return { lang, label };
}

/**
 * Parse a guide Markdown file (frontmatter + safe body blocks).
 * Raw HTML is never parsed or emitted. Heading outline is normalized to h2/h3 only
 * (never emits h1 or skips levels).
 */
export function parseGuideMarkdown(raw: string): {
  meta: Record<string, string>;
  headings: GuideHeading[];
  blocks: GuideBlock[];
} {
  const normalized = raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const meta: Record<string, string> = {};
  const headings: GuideHeading[] = [];
  const blocks: GuideBlock[] = [];
  const usedHeadingIds = new Set<string>();

  let i = 0;
  if (lines[0]?.trim() === "---") {
    let endIdx = -1;
    for (let j = 1; j < lines.length; j += 1) {
      if (lines[j].trim() === "---") {
        endIdx = j;
        break;
      }
    }
    if (endIdx > 0) {
      for (let j = 1; j < endIdx; j += 1) {
        const m = /^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/u.exec(lines[j].trim());
        if (!m) continue;
        const key = m[1].trim();
        const val = m[2].trim().replace(/^["']|["']$/gu, "");
        if (val) meta[key] = val;
      }
      i = endIdx + 1;
    }
  }

  let seenH2 = false;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const fence = /^```(.*)$/u.exec(trimmed);
    if (fence) {
      const { lang, label } = parseFenceMeta(fence[1] ?? "");
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/u.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({
        type: "copy",
        lang,
        label,
        text: codeLines.join("\n"),
      });
      continue;
    }

    const clipDirective = /^:::clip\s+([a-z0-9-]+)\s*$/u.exec(trimmed);
    if (clipDirective) {
      blocks.push({ type: "clip", recipeSlug: clipDirective[1] });
      i += 1;
      continue;
    }

    if (trimmed === ":::cards") {
      const items: GuideCardItem[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== ":::") {
        const row = lines[i].trim();
        if (/^[-*]\s+/u.test(row)) {
          const content = row.replace(/^[-*]\s+/u, "");
          const pipe = content.indexOf("|");
          if (pipe > 0) {
            const title = content.slice(0, pipe).trim();
            const text = content.slice(pipe + 1).trim();
            if (title && text) items.push({ title, text });
          }
        }
        i += 1;
      }
      if (i < lines.length && lines[i].trim() === ":::") i += 1;
      if (items.length > 0) {
        blocks.push({ type: "cards", items });
      }
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*$/u.exec(trimmed);
    if (heading) {
      const rawDepth = heading[1].length;
      // Normalize outline: body never emits h1, and never jumps to h3 before an h2 exists.
      const level: 2 | 3 = rawDepth >= 3 && seenH2 ? 3 : 2;
      if (level === 2) seenH2 = true;
      const inlines = parseGuideInline(heading[2].trim());
      const plain = inlinePlainText(inlines).trim();
      const baseId = headingToAnchorId(plain);
      let id = baseId;
      let suffix = 2;
      while (usedHeadingIds.has(id)) {
        id = `${baseId}-${suffix}`;
        suffix += 1;
      }
      usedHeadingIds.add(id);
      headings.push({ id, level, text: plain });
      blocks.push({ type: "heading", id, level, text: plain, inlines });
      i += 1;
      continue;
    }

    if (/^[-*]\s+/u.test(trimmed)) {
      const items: GuideInline[][] = [];
      while (i < lines.length && /^[-*]\s+/u.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^[-*]\s+/u, "");
        items.push(parseGuideInline(itemText));
        i += 1;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    if (/^\d+\.\s+/u.test(trimmed)) {
      const items: GuideInline[][] = [];
      while (i < lines.length && /^\d+\.\s+/u.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^\d+\.\s+/u, "");
        items.push(parseGuideInline(itemText));
        i += 1;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    const paraLines: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/u.test(lines[i].trim()) &&
      !/^:::/u.test(lines[i].trim()) &&
      !/^#{1,6}\s+/u.test(lines[i].trim()) &&
      !/^[-*]\s+/u.test(lines[i].trim()) &&
      !/^\d+\.\s+/u.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    const paraText = paraLines.join(" ");
    blocks.push({ type: "paragraph", inlines: parseGuideInline(paraText) });
  }

  return { meta, headings, blocks };
}

export type LoadGuidesOptions = {
  lang?: SiteLang;
  contentDir?: string;
  validateClips?: boolean;
};

/**
 * Load and validate all Markdown guides from `content/learn/*.md` (pure filesystem, no `.git` needed).
 */
export function loadGuides(options: LoadGuidesOptions = {}): GuideEntry[] {
  const contentDir = resolve(
    /*turbopackIgnore: true*/ options.contentDir ?? defaultLearnContentDir(),
  );
  const validateClips = options.validateClips ?? true;

  if (
    !existsSync(/*turbopackIgnore: true*/ contentDir) ||
    !statSync(/*turbopackIgnore: true*/ contentDir).isDirectory()
  ) {
    throw new Error(`Learn content directory not found: ${contentDir}`);
  }

  const files = readdirSync(/*turbopackIgnore: true*/ contentDir, {
    withFileTypes: true,
  })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".md") &&
        !entry.name.endsWith(".it.md"),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    throw new Error(`No guide Markdown files found in ${contentDir}`);
  }

  const seenSlugs = new Set<string>();
  const guides: GuideEntry[] = [];

  for (const fileName of files) {
    const fileSlug = basename(fileName, ".md");
    if (!SAFE_SLUG_RE.test(fileSlug)) {
      throw new Error(`Invalid guide filename slug: ${fileName}`);
    }
    const raw = readFileSync(
      /*turbopackIgnore: true*/ join(
        /*turbopackIgnore: true*/ contentDir,
        fileName,
      ),
      "utf8",
    );
    const parsed = parseGuideMarkdown(raw);
    const lang = options.lang ?? "en";
    const translation = join(
      /*turbopackIgnore: true*/ contentDir,
      `${fileSlug}.${lang}.md`,
    );
    const translated = lang !== "en" && existsSync(translation);
    const body = translated
      ? parseGuideMarkdown(readFileSync(translation, "utf8"))
      : parsed;
    const meta = parsed.meta;

    const slug = meta.slug || fileSlug;
    if (slug !== fileSlug) {
      throw new Error(
        `Guide "${fileName}" frontmatter slug "${slug}" does not match filename`,
      );
    }
    if (seenSlugs.has(slug)) {
      throw new Error(`Duplicate guide slug: ${slug}`);
    }
    seenSlugs.add(slug);

    const order = Number(meta.order);
    if (!Number.isInteger(order) || order <= 0) {
      throw new Error(`Guide "${slug}" must have a positive integer order`);
    }

    const group = meta.group as GuideGroupId;
    if (!VALID_GROUPS.has(group)) {
      throw new Error(
        `Guide "${slug}" has invalid group "${meta.group ?? ""}"`,
      );
    }

    const icon = (meta.icon || "book") as GuideIconName;
    if (!VALID_ICONS.has(icon)) {
      throw new Error(`Guide "${slug}" has invalid icon "${icon}"`);
    }

    const titleEn = meta.title;
    const summaryEn = meta.summary;
    if (!titleEn || !summaryEn) {
      throw new Error(`Guide "${slug}" is missing required title or summary`);
    }

    const heroCover = meta.heroCover || "";
    if (!heroCover.startsWith("/site/")) {
      throw new Error(
        `Guide "${slug}" heroCover must point to a /site/ asset (got "${heroCover}")`,
      );
    }

    if (body.headings.length === 0) {
      throw new Error(`Guide "${slug}" must contain at least one ## heading`);
    }

    if (validateClips) {
      for (const block of body.blocks) {
        if (block.type === "clip") {
          const recipe = getRecipeBySlug(block.recipeSlug);
          if (!recipe) {
            throw new Error(
              `Guide "${slug}" references unknown recipe clip "${block.recipeSlug}"`,
            );
          }
        }
      }
    }

    guides.push({
      slug,
      order,
      group,
      featured: meta.featured === "true",
      icon,
      title: {
        en: titleEn,
        it: meta.title_it || titleEn,
      },
      summary: {
        en: summaryEn,
        it: meta.summary_it || summaryEn,
      },
      readTime: meta.readTime || "4 min",
      heroCover,
      heroAlt: {
        en: meta.heroAlt || titleEn,
        it: meta.heroAlt_it || meta.heroAlt || titleEn,
      },
      contentLang: translated ? lang : "en",
      headings: body.headings,
      blocks: body.blocks,
    });
  }

  return guides.sort(
    (a, b) => a.order - b.order || a.slug.localeCompare(b.slug),
  );
}

const cachedGuides = new Map<SiteLang, GuideEntry[]>();

export function getPublishedGuides(lang: SiteLang = "en"): GuideEntry[] {
  const existing = cachedGuides.get(lang);
  if (existing) return existing;
  const guides = loadGuides({ lang });
  cachedGuides.set(lang, guides);
  return guides;
}

export function resetGuidesCache(): void {
  cachedGuides.clear();
}

export function getGuideBySlug(slug: string): GuideEntry | null {
  return getPublishedGuides().find((g) => g.slug === slug) ?? null;
}

export function getFeaturedGuide(guides: readonly GuideEntry[]): GuideEntry {
  return guides.find((g) => g.featured) ?? guides[0];
}

export function getGuideNeighbors(
  guides: readonly GuideEntry[],
  slug: string,
): GuideNeighbors {
  const index = guides.findIndex((g) => g.slug === slug);
  if (index === -1) {
    return { previous: null, next: null };
  }
  return {
    previous: index > 0 ? guides[index - 1] : null,
    next: index < guides.length - 1 ? guides[index + 1] : null,
  };
}
