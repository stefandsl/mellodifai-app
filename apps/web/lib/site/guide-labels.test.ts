import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { tokenButtons } from "../../app/(studio)/(app)/settings/agents/token-buttons";
import { publishingCopy } from "../../components/studio/publishing/copy";
import { type StudioKey, studioCopy } from "../studio/i18n";
import { defaultLearnContentDir, loadGuides } from "./learn";

// In guide prose, bold and quotation marks identify literal studio controls.
// Code samples, prompts and frontmatter have their own quoting conventions.
function prose(source: string) {
  return source
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, "")
    .replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gmu, "")
    .replace(/`[^`\n]*`/gu, "");
}
function labels(text: string) {
  return Array.from(
    text.matchAll(
      /\*\*(.+?)\*\*|“([^”]+)”|"([^"\n]+)"|«([^»]+)»|‘([^’]+)’|(?<!\p{L})'([^'\n]+)'(?!\p{L})/gu,
    ),
    (match) => match.slice(1).find(Boolean),
  );
}

const unmarkedControl =
  /\b(?:[Cc]lick|[Pp]ress|[Ss]elect|[Uu]se|[Cc]hoose|[Ss]eleziona|[Uu]sa|[Ss]cegli|[Pp]remi|[Cc]licca)\s+\p{Lu}/u;

it.each([
  "Click",
  "Press",
  "Select",
  "Use",
  "Choose",
  "Clicca",
  "Premi",
  "Seleziona",
  "Usa",
  "Scegli",
])("detects an unmarked control after %s", (verb) => {
  for (const form of [verb, verb.toLowerCase()]) {
    expect(`${form} Invented`).toMatch(unmarkedControl);
    expect(`${form} **Invented**`).not.toMatch(unmarkedControl);
  }
});

const dir = defaultLearnContentDir();
for (const file of readdirSync(dir).filter((name) => name.endsWith(".md"))) {
  const lang = file.endsWith(".it.md") ? "it" : "en";
  const dictionary = new Set([
    ...Object.values(studioCopy[lang]),
    ...Object.values(publishingCopy[lang]),
    ...Object.values(tokenButtons),
  ]);
  const text = prose(readFileSync(join(dir, file), "utf8"));
  it(`checks every marked studio label in ${file} against ${lang} copy`, () => {
    for (const label of labels(text))
      expect(dictionary, `${file}: ${label}`).toContain(label);
    expect(text).not.toMatch(unmarkedControl);
  });
}
it("recognizes bold and quoted labels without treating apostrophes as controls", () => {
  expect(
    labels(`**One**, "Two", “Three”, «Four», 'Five', ‘Six’, a song's title`),
  ).toEqual(["One", "Two", "Three", "Four", "Five", "Six"]);
});

for (const lang of ["en", "it"] as const) {
  const guides = loadGuides({ lang });
  it(`loads all six ${lang} bodies and their own section headings`, () => {
    expect(guides).toHaveLength(6);
    for (const guide of guides) {
      expect(guide.contentLang).toBe(lang);
      const file = join(dir, guide.slug + (lang === "it" ? ".it.md" : ".md"));
      expect(readFileSync(file, "utf8")).toContain(
        `## ${guide.headings[0].text}`,
      );
    }
  });

  it(`walks from remake acceptance to the queued song in the ${lang} library`, () => {
    const file =
      lang === "it" ? "remake-from-youtube.it.md" : "remake-from-youtube.md";
    const lastSection =
      prose(readFileSync(join(dir, file), "utf8"))
        .split(/^## /mu)
        .at(-1) ?? "";
    expect(labels(lastSection)).toEqual([
      studioCopy[lang]["remake.accept"],
      studioCopy[lang]["nav.library"],
      studioCopy[lang]["remake.openSong"],
    ]);
    expect(lastSection).toMatch(
      lang === "it" ? /in coda/u : /queues generation/u,
    );
  });

  it(`describes the visible mixer buttons in ${lang}`, () => {
    const file = lang === "it" ? "voice-and-stems.it.md" : "voice-and-stems.md";
    const text = prose(readFileSync(join(dir, file), "utf8"));
    expect(text).toMatch(
      lang === "it" ? /icona.*triangolo/iu : /triangular play icon/iu,
    );
    expect(text).toMatch(
      lang === "it"
        ? /pulsante S .*isolare la voce/u
        : /S button .*hear the voice alone/u,
    );
    expect(text).toMatch(
      lang === "it"
        ? /pulsante M .*sentire la base/u
        : /M button .*hear the backing/u,
    );
  });

  const controls: Record<string, StudioKey[]> = {
    "remake-from-youtube": [
      "remake.start",
      "remake.stage.ingest",
      "remake.stage.analyse",
      "remake.stage.rewrite",
      "remake.stage.review",
    ],
    "rewrite-lyrics": ["rw.playPart", "rw.create", "rw.keep", "rw.discard"],
    "voice-and-stems": [
      "create.seed",
      "create.seedFixed",
      "stems.start",
      "stems.all",
    ],
  };
  for (const [slug, keys] of Object.entries(controls)) {
    it(`names the controls for ${slug} in ${lang}`, () => {
      const file = join(dir, slug + (lang === "it" ? ".it.md" : ".md"));
      expect(labels(prose(readFileSync(file, "utf8")))).toEqual(
        expect.arrayContaining(keys.map((key) => studioCopy[lang][key])),
      );
    });
  }
  it(`names both ends of the publishing workflow in ${lang}`, () => {
    const file = join(
      dir,
      lang === "it" ? "publish-youtube.it.md" : "publish-youtube.md",
    );
    expect(labels(prose(readFileSync(file, "utf8")))).toEqual(
      expect.arrayContaining([
        publishingCopy[lang].start,
        publishingCopy[lang].reopen,
      ]),
    );
  });
}
