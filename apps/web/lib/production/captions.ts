import type { Line } from "./model";

function stamp(seconds: number) {
  const n = Math.round(seconds * 1000);
  const two = (v: number) => String(Math.floor(v)).padStart(2, "0");
  return `${two(n / 3600000)}:${two((n / 60000) % 60)}:${two((n / 1000) % 60)}.${String(n % 1000).padStart(3, "0")}`;
}

// Keep caption data on the PC. A rendered excerpt has its own time origin.
export function captions(
  lines: Pick<Line, "text" | "start" | "end">[],
  from = 0,
  duration = Infinity,
) {
  const cues: string[] = [];
  for (const line of lines) {
    if (line.start == null || line.end == null) continue;
    const start = Math.max(0, line.start - from);
    const end = Math.min(duration, line.end - from);
    if (
      !Number.isFinite(start + end) ||
      start >= end ||
      stamp(start) === stamp(end)
    )
      continue;
    const text = line.text
      .replace(/\s+/gu, " ")
      .trim()
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    if (text) cues.push(`${stamp(start)} --> ${stamp(end)}\n${text}`);
  }
  if (!cues.length) return undefined;
  return `data:text/vtt;charset=utf-8,${encodeURIComponent(`WEBVTT\n\n${cues.join("\n\n")}\n`)}`;
}
