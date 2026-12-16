import type { Line, Result, Scene } from "../../lib/production/model";
import { hash } from "./media";

const clean = (value: string) => value.replace(/\s+/gu, " ").trim();
const finite = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n);

export type TimingLine = {
  text: string;
  section?: string;
  words: { w: string; start: number; end: number }[];
};
export function timedLines(raw: TimingLine[], duration: number): Line[] {
  const counts = new Map<string, number>();
  let last = -1;
  return raw.map((entry, i) => {
    const text = clean(entry.text);
    const section = clean(entry.section ?? "");
    const start = entry.words[0]?.start;
    const end = entry.words.at(-1)?.end;
    if (
      !text ||
      !finite(start) ||
      !finite(end) ||
      start < 0 ||
      start < last ||
      start >= duration ||
      end <= start ||
      end > duration + 1 ||
      entry.words.some(
        (w) =>
          !finite(w.start) || !finite(w.end) || w.start < 0 || w.end < w.start,
      )
    )
      throw new Error(`Invalid lyric timing on line ${i + 1}`);
    last = start;
    // Inserting an unrelated line must not move existing editorial marks.
    const base = hash(`${section}\n${text.normalize("NFC")}`).slice(0, 16);
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    return {
      id: `l-${base}-${n}`,
      text,
      section,
      start,
      end: Math.min(end, duration),
      ...(entry.words.some(
        (w, j) => j > 0 && w.start < entry.words[j - 1].start,
      )
        ? { wordOrderWarning: true }
        : {}),
    };
  });
}
function stamp(raw: string) {
  const [h, m, s] = raw.replace(",", ".").split(":").map(Number);
  return h * 3600 + m * 60 + s;
}
export function readCaptions(text: string, duration: number) {
  const lines: TimingLine[] = [];
  for (const block of text
    .replace(/^\uFEFF/u, "")
    .trim()
    .split(/\r?\n\s*\r?\n/u)) {
    const parts = block.split(/\r?\n/u);
    const i = parts.findIndex((p) => p.includes("-->"));
    const times = parts[i]?.match(
      /^(\d\d:\d\d:\d\d[.,]\d+)\s+-->\s+(\d\d:\d\d:\d\d[.,]\d+)/u,
    );
    if (!times) throw new Error("Invalid subtitle timecode");
    const value = clean(
      parts
        .slice(i + 1)
        .join(" ")
        .replace(/<[^>]+>/gu, ""),
    );
    if (value)
      lines.push({
        text: value,
        words: [{ w: value, start: stamp(times[1]), end: stamp(times[2]) }],
      });
  }
  return timedLines(lines, duration);
}
export function sceneLabel(lines: Line[], time: number) {
  const line = lines.find((l) => (l.start ?? 0) <= time && (l.end ?? 0) > time);
  return line?.text ?? lines.find((l) => (l.start ?? 0) > time)?.text ?? "";
}
export function stillScene(
  index: number,
  time: number,
  image: string,
  label: string,
): Scene {
  return { id: `frame-${index + 1}`, time, image, label };
}
export function parseWeekly(report: {
  date: string;
  rows: Record<string, unknown>[];
}) {
  const results: Result[] = [];
  const map = new Map<string, string>();
  for (const row of report.rows) {
    if (
      typeof row.id !== "string" ||
      !row.id ||
      typeof row.title !== "string" ||
      (row.kind !== "long" && row.kind !== "short")
    )
      continue;
    const id = hash(row.id);
    map.set(row.id, id);
    results.push({
      id,
      title: row.title,
      language: typeof row.lang === "string" ? row.lang : "",
      format: row.kind,
      week: finite(row.week) ? row.week : null,
      retention: finite(row.pct) ? row.pct : null,
      subscribers: finite(row.subs) ? row.subs : null,
    });
  }
  return { results, measuredAt: report.date, map };
}
