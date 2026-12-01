// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const WEB_DIR = path.resolve(import.meta.dirname, "..");

// Italian words where an ASCII apostrophe after a final vowel is a typo for an accented vowel
// (as opposed to legitimate elisions like po', di', da', fa', va', sta', ca', mo').
const APOSTROPHE_ACCENT_RE =
  /(?<![A-Za-zÀ-ÿ'])((?:c'|n'|cos'|com'|dov'|quant'|qual')?e|puo|piu|gia|perche|finche|cosi|sara|fara|potra|dovra|avra|andra|verra|stara|dara|cio|cioe|poiche|percio|benche|affinche|anziche|nonche|sicche|giu|pero|citta|qualita|velocita|attivita|possibilita|novita|verita|liberta|facolta|difficolta|priorita|modalita|funzionalita|pubblicita)'(?=(?:\s|[.,;:!?)"\]}<]|$))/giu;

function findItalianApostropheAccents(source: string): string[] {
  const hits: string[] = [];
  for (const line of source.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
    for (const match of line.matchAll(APOSTROPHE_ACCENT_RE)) {
      const idx = match.index ?? 0;
      const before = line.slice(0, idx);
      const after = line.slice(idx + match[0].length);
      // Skip JS single-quoted literal tokens like `'e'` or `case 'e':`.
      if (before.endsWith("'") && /^[,;)\]:\s}]/u.test(after)) continue;
      hits.push(`${match[0]} (${trimmed.slice(0, 80)})`);
    }
  }
  return hits;
}

it("flags Italian apostrophe-accent typos when introduced", () => {
  expect(
    findItalianApostropheAccents(
      "const msg = \"La pubblicazione e' spenta, non puo' partire piu' gia' perche' manca.\";",
    ).length,
  ).toBe(5);
  expect(
    findItalianApostropheAccents(
      "const ok = \"La pubblicazione è spenta, di' un po' cosa c'è.\";",
    ),
  ).toEqual([]);
});

it("has zero Italian apostrophe-accent typos across apps/web source files", () => {
  const files = execFileSync("git", ["ls-files", "."], {
    cwd: WEB_DIR,
    encoding: "utf8",
  })
    .trim()
    .split(/\r?\n/u)
    .filter(
      (rel) =>
        /\.(ts|tsx|js|jsx|mjs|json|md|mdx)$/u.test(rel) &&
        !rel.includes(".test.") &&
        !rel.includes(".spec.") &&
        !rel.startsWith("e2e/"),
    );

  const violations: string[] = [];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(WEB_DIR, rel), "utf8");
    const found = findItalianApostropheAccents(content);
    for (const hit of found) violations.push(`${rel}: ${hit}`);
  }
  expect(violations).toEqual([]);
});
