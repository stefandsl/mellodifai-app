import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { RewriteData } from "@/lib/studio/rewrite";

type Span = { label: string; start: number; end: number };
export function RangeTracks({
  lang,
  lines,
  tracks = [],
  duration,
  range,
}: {
  lang: "it" | "en";
  lines: Span[];
  tracks?: RewriteData["tracks"];
  duration: number;
  range: { start: number; end: number };
}) {
  const it = lang === "it";
  const lanes: [string, Span[]][] = [
    [it ? "Testo" : "Lyrics", lines],
    [it ? "Sezioni" : "Sections", tracks.filter((t) => t.kind === "section")],
    [it ? "Inquadrature" : "Shots", tracks.filter((t) => t.kind === "shot")],
  ];
  const pct = (s: number) =>
    `${Math.max(0, Math.min(100, (s / duration) * 100))}%`;
  return (
    <VStack gap={2}>
      <Heading level={3}>{it ? "Voce e musica" : "Vocals and music"}</Heading>
      {lanes.map(([name, items]) => (
        <VStack key={name} gap={0}>
          <Text>
            {name}
            {items.length ? "" : it ? " · nessun dato" : " · no data"}
          </Text>
          <svg
            width="100%"
            className="h-6 w-full"
            role="img"
            aria-label={`${name}: ${items.map((i) => `${i.label} (${i.start.toFixed(1)} - ${i.end.toFixed(1)} s)`).join(", ")}`}
          >
            <title>{name}</title>
            {items.map((item) => {
              const selected = item.start < range.end && item.end > range.start;
              return (
                <svg
                  key={`${item.start}-${item.label}`}
                  x={pct(item.start)}
                  width={pct(item.end - item.start)}
                  height="100%"
                >
                  <title>{item.label}</title>
                  <rect
                    width="100%"
                    height="95%"
                    fill={selected ? "var(--brand)" : "var(--surface-2)"}
                    stroke="var(--surface-1)"
                  />
                  <text
                    x="0.3em"
                    y="1.1em"
                    className="text-xs"
                    fill="var(--fg)"
                  >
                    {item.label}
                  </text>
                </svg>
              );
            })}
            <rect
              x={pct(range.start)}
              width={pct(range.end - range.start)}
              height="100%"
              fill="currentColor"
              opacity={0.12}
            />
          </svg>
        </VStack>
      ))}
    </VStack>
  );
}
