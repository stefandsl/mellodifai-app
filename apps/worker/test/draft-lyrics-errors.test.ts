import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sungLineCount } from "@mellodifai/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryDb } from "../src/db.js";
import type { Engine } from "../src/engine.js";
import type { StageContext } from "../src/loop.js";
import type { Storage } from "../src/storage.js";
import { recordingLedger } from "./support/ledger.js";

const SHIPPED_ENGINE = fileURLToPath(new URL("../engine", import.meta.url));

function makeContext(
  secretsValues: Record<string, string>,
  lang: "it" | "en" | "ja" = "it",
): StageContext {
  const db = new InMemoryDb();
  return {
    job: {
      id: "job-1",
      version_id: "ver-1",
      stage: "draft_lyrics",
      status: "running",
      idempotency_key: "draft_lyrics:ver-1:1",
    },
    version: {
      id: "ver-1",
      project_id: "proj-1",
      lang,
      status: "drafting",
    },
    project: {
      id: "proj-1",
      topic: "Una canzone pop allegra sul mare d'estate, 30 secondi",
      theme: "vbp",
    },
    ws: {
      root: "E:/tmp/ws",
      versionsDir: "E:/tmp/ws/v",
      outDir: "E:/tmp/ws/o",
    } as unknown as StageContext["ws"],
    engine: {} as Engine,
    storage: {} as Storage,
    log: async () => {},
    progress: async () => {},
    secrets: { values: secretsValues, redact: (s) => s },
    db,
    providerLedger: () => recordingLedger(),
    signal: new AbortController().signal,
  };
}

function make80LineLyrics(prefix: string): string {
  const sections: Array<[string, number]> = [
    ["[Intro]", 4],
    ["[Verse 1]", 12],
    ["[Pre-Chorus]", 6],
    ["[Chorus]", 10],
    ["[Verse 2]", 12],
    ["[Pre-Chorus]", 6],
    ["[Chorus]", 10],
    ["[Bridge]", 6],
    ["[Chorus]", 10],
    ["[Outro]", 4],
  ];
  let n = 0;
  return sections
    .map(([tag, count]) => {
      const lines = Array.from({ length: count }, () => `${prefix} ${++n}`);
      return `${tag}\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("draftLyrics error handling and language reference selection", () => {
  it("fails with OPENROUTER_API_KEY missing before reading engine files", async () => {
    const emptyEngine = mkdtempSync(join(tmpdir(), "mdf-empty-engine-"));
    vi.stubEnv("MELLODIFAI_ENGINE_ROOT", emptyEngine);
    vi.resetModules();
    try {
      const { draftLyrics } = await import("../src/stages/draft-lyrics.js");
      await expect(draftLyrics(makeContext({}))).rejects.toThrow(
        /OPENROUTER_API_KEY is not set/u,
      );
    } finally {
      rmSync(emptyEngine, { recursive: true, force: true });
    }
  });

  it("uses the Italian translate label for non-it/en languages on the shipped engine (Finding 4)", async () => {
    vi.stubEnv("MELLODIFAI_ENGINE_ROOT", SHIPPED_ENGINE);
    vi.resetModules();
    const {
      draftLyrics,
      draftReference,
      draftReferenceLyrics,
      draftReferenceTitle,
    } = await import("../src/stages/draft-lyrics.js");

    const jaRef = await draftReference("ja");
    expect(jaRef).toContain(
      "80-line structural template (Italian; translate into the requested language):",
    );
    expect(jaRef).toContain("Luci sul porto");
    expect(sungLineCount(await draftReferenceLyrics("ja"))).toBe(80);
    expect(await draftReferenceTitle("ja")).toBe("Luci sul porto");

    // Native shipped it and en references do NOT carry the translate label.
    const itRef = await draftReference("it");
    expect(itRef).not.toContain("translate into the requested language");
    const enRef = await draftReference("en");
    expect(enRef).not.toContain("translate into the requested language");
    expect(enRef).toContain("Harbor Lights");

    let sentUserPrompt = "";
    const generatedLyrics = make80LineLyrics("Natsu no umi");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        sentUserPrompt =
          body.messages?.find((m) => m.role === "user")?.content ?? "";
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: "Natsu no umi",
                    lyrics: generatedLyrics,
                    style: "Upbeat Japanese summer pop, 120 BPM",
                    exclude: "heavy metal",
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 200 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const budgetFile = join(tmpdir(), `mdf-draft-ja-${Date.now()}.json`);
    try {
      const result = await draftLyrics(
        makeContext(
          {
            OPENROUTER_API_KEY: "test-key",
            LYRICS_JURY: "off",
            LYRICS_DAILY_CAP: "50",
            LYRICS_STATE_FILE: budgetFile,
            SUPABASE_URL: "http://127.0.0.1:45621",
            SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
          },
          "ja",
        ),
      );
      expect(result.versionStatus).toBe("lyrics_review");
      expect(sentUserPrompt).toContain(
        "80-line structural template (Italian; translate into the requested language):",
      );
    } finally {
      rmSync(budgetFile, { force: true });
    }
  });

  it("lets the owner's own Italian reference win over any default and never invents a missing title (Finding 4)", async () => {
    const ownerEngine = mkdtempSync(join(tmpdir(), "mdf-owner-engine-"));
    try {
      const itDir = join(ownerEngine, "versions", "it");
      mkdirSync(itDir, { recursive: true });
      const ownerLyrics = make80LineLyrics("Riga personale del proprietario");
      writeFileSync(join(itDir, "lyrics.txt"), ownerLyrics, "utf8");
      writeFileSync(join(itDir, "title.txt"), "Titolo personale", "utf8");
      writeFileSync(join(itDir, "style.txt"), "Stile personale", "utf8");

      const { draftReference, draftReferenceLyrics, draftReferenceTitle } =
        await import("../src/stages/draft-lyrics.js");

      const jaRef = await draftReference("ja", ownerEngine);
      expect(jaRef).toContain(
        "80-line structural template (Italian; translate into the requested language):",
      );
      expect(jaRef).toContain("Titolo personale");
      expect(jaRef).toContain("Riga personale del proprietario 1");
      expect(jaRef).not.toContain("Luci sul porto");
      expect(await draftReferenceLyrics("ja", ownerEngine)).toBe(ownerLyrics);
      expect(await draftReferenceTitle("ja", ownerEngine)).toBe(
        "Titolo personale",
      );

      // If a language folder has lyrics.txt and style.txt but no title.txt, do not substitute a fake title.
      const jaDir = join(ownerEngine, "versions", "ja");
      mkdirSync(jaDir, { recursive: true });
      writeFileSync(
        join(jaDir, "lyrics.txt"),
        make80LineLyrics("Japanese custom"),
        "utf8",
      );
      writeFileSync(join(jaDir, "style.txt"), "J-Pop custom", "utf8");
      await expect(draftReference("ja", ownerEngine)).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      rmSync(ownerEngine, { recursive: true, force: true });
    }
  });
});
