import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MotionCard } from "../../../worker/src/studio/canvas";
import type { Line, Scene } from "../../lib/production/model";
import { sceneSheet, sceneSheetSchema } from "../../lib/production/scene-sheet";
import { hash } from "./media";
import type { TimingLine } from "./parse";

function text(value: string) {
  return value
    .trim()
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\p{P}\p{Z}]/gu, "");
}

// Scope the occurrence counter to one line. An insertion elsewhere in a song
// cannot silently move an editorial marker onto a different word.
function anchors(timing: TimingLine[], lines: Line[]) {
  return timing.map((line, i) => {
    const l = lines[i];
    if (!l || text(line.text) !== text(l.text))
      throw new Error("Unmatched lyric");
    const seen = new Map<string, number>();
    return line.words.map((w) => {
      const key = text(w.w);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return {
        id: `w-${hash(`${l.id}\n${key}\n${n}`)}`,
        text: w.w,
        start: w.start,
      };
    });
  });
}
export function resolveStory(
  cards: MotionCard[],
  timing: TimingLine[],
  lines: Line[],
  duration: number,
): Scene[] {
  const words = anchors(timing, lines);
  const counts = new Map<string, number>();
  let last = -1;
  return cards.map((card, index) => {
    const start = Math.max(0, card.start);
    const end = Math.min(card.end, duration);
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < last ||
      end <= start ||
      card.start < -0.5 ||
      card.end > duration + 1.1
    )
      throw new Error(`Invalid scene time at ${index + 1}`);
    last = start;
    const line = card.line == null ? undefined : lines[card.line];
    const word =
      card.line == null ? undefined : words[card.line]?.[card.from ?? 0];
    if (card.line != null && (!word || !line))
      throw new Error(`Invalid word anchor on scene ${index + 1}`);
    const direction = card.words
      .map((w) => w.text)
      .join(" ")
      .replace(/\s+/gu, " ")
      .trim();
    const label = line?.text || direction || card.label;
    const key = hash(word?.id ?? `title:${label}`);
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return {
      id: `card-${key}-${n}`,
      start,
      end,
      time: Number((start + (end - start) * 0.63).toFixed(3)),
      label,
      ...(line && word
        ? { lineId: line.id, wordId: word.id, word: word.text }
        : {}),
      ...(direction && text(direction) !== text(label) ? { direction } : {}),
    };
  });
}

// The initial editable shot list for a new language, before a local artist adds
// title cards or subdivides a line. No locale-specific program is synthesized.
export function draftStory(
  timing: TimingLine[],
  lines: Line[],
  duration: number,
) {
  const cards: MotionCard[] = lines.map((l, i) => ({
    start: l.start ?? 0,
    end: lines[i + 1]?.start ?? duration,
    line: i,
    from: 0,
    label: l.text,
    words: [],
  }));
  return resolveStory(cards, timing, lines, duration);
}

export function readSceneSheet(
  input: unknown,
  timing: TimingLine[],
  lines: Line[],
  duration: number,
): Scene[] {
  const { cards } = sceneSheetSchema.parse(input);
  const words = anchors(timing, lines);
  const refs = new Map(
    lines.map((line, i) => [
      line.id,
      new Map(words[i].map((w) => [w.id, w.text])),
    ]),
  );
  const ids = new Set<string>();
  let previous = -1;
  return cards.map((card, index) => {
    const { start, end } = card;
    if (start < previous || start >= end || end > duration || ids.has(card.id))
      throw Error(`Invalid scene time or duplicate ID at ${index + 1}`);
    previous = start;
    ids.add(card.id);
    const word =
      card.lineId && card.wordId
        ? refs.get(card.lineId)?.get(card.wordId)
        : undefined;
    if (card.wordId && !word)
      throw Error(`Unknown word or lyric on scene ${index + 1}`);
    return {
      ...card,
      word,
      time: Number((start + (end - start) * 0.63).toFixed(3)),
    };
  });
}

// Content-addressed drafts are never overwritten. Edited sheets belong in
// separate private files and must be explicitly named in the input manifest.
export async function writeDraft(
  studio: string,
  timing: TimingLine[],
  lines: Line[],
  duration: number,
) {
  const scenes = draftStory(timing, lines, duration);
  const sheet = sceneSheet(scenes);
  readSceneSheet(sheet, timing, lines, duration);
  const words = anchors(timing, lines);
  const reference = lines.map((l, i) => ({
    lineId: l.id,
    text: l.text,
    words: words[i],
  }));
  const folder = join(
    studio,
    "stories",
    hash(JSON.stringify([sheet, reference])),
  );
  await mkdir(folder, { recursive: true, mode: 0o700 });
  for (const [file, body] of [
    ["draft.json", sheet],
    ["anchors.json", reference],
  ] as const) {
    const path = join(folder, file);
    const text = JSON.stringify(body, null, 2);
    try {
      await writeFile(path, text, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "EEXIST" ||
        (await readFile(path, "utf8")) !== text
      )
        throw error;
    }
  }
  return { scenes, folder };
}
