import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// Count handlers, not imports: the remake editor has three independent actions.
it.each([
  ["components/studio/create/create-panel.tsx", 1],
  ["components/studio/create/lyrics-ai.tsx", 1],
  ["components/studio/create/remake-card.tsx", 3],
  ["components/studio/editor/clock-field.tsx", 1],
  ["components/studio/feed/title-editor.tsx", 1],
  ["components/studio/import/import-dialog.tsx", 1],
  ["components/studio/playlists/playlist-view.tsx", 1],
  ["components/studio/search/search-view.tsx", 1],
  ["components/studio/ui.tsx", 1],
  ["lib/site/islands/home.ts", 1],
  ["lib/site/islands/shell.ts", 1],
] as const)(
  "%s routes every Enter action through the IME guard",
  (path, count) => {
    const source = readFileSync(
      resolve(import.meta.dirname, "../..", path),
      "utf8",
    );
    expect(source.match(/\bconsumeSubmitEnter\(/gu) ?? []).toHaveLength(count);
    expect(source).not.toMatch(/["']Enter["']/u);
  },
);
