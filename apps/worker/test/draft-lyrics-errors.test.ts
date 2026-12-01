import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sungLineCount } from "@mellodifai/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryDb } from "../src/db.js";
import type { Engine } from "../src/engine.js";
import type { StageContext } from "../src/loop.js";
import {
  draftLyrics,
  draftReference,
  draftReferenceLyrics,
} from "../src/stages/draft-lyrics.js";
import type { Storage } from "../src/storage.js";
import { recordingLedger } from "./support/ledger.js";

const readFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: readFileMock };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function makeContext(secretsValues: Record<string, string>): StageContext {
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
      lang: "it",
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

describe("draftLyrics error handling (Bug 1)", () => {
  it("fails with OPENROUTER_API_KEY missing before reading engine files", async () => {
    readFileMock.mockRejectedValue(
      Object.assign(
        new Error(
          "ENOENT: no such file or directory, open 'E:\\MellodifAI-App\\data\\engine\\versions\\it\\lyrics.txt'",
        ),
        { code: "ENOENT" },
      ),
    );
    await expect(draftLyrics(makeContext({}))).rejects.toThrow(
      /OPENROUTER_API_KEY is not set/u,
    );
    expect(readFileMock).not.toHaveBeenCalled();
  });

  it("drafts a song using built-in 80-line reference templates when data\\engine is empty (Finding 3)", async () => {
    readFileMock.mockRejectedValue(
      Object.assign(
        new Error(
          "ENOENT: no such file or directory, open 'E:\\MellodifAI-App\\data\\engine\\versions\\it\\lyrics.txt'",
        ),
        { code: "ENOENT" },
      ),
    );
    for (const lang of ["it", "en", "fr"]) {
      const ref = await draftReference(lang);
      expect(ref).toContain("lyrics.txt:");
      expect(ref).toContain("title.txt:");
      expect(ref).toContain("style.txt:");
      const refLyrics = await draftReferenceLyrics(lang);
      expect(sungLineCount(refLyrics)).toBe(80);
    }

    const generatedLyrics = Array.from(
      { length: 80 },
      (_, i) => `Riga originale del mare numero ${i + 1}`,
    ).join("\n");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      title: "Estate sul mare",
                      lyrics: generatedLyrics,
                      style: "Upbeat Italian summer pop, 120 BPM",
                      exclude: "heavy metal",
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 100, completion_tokens: 200 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );

    const budgetFile = join(tmpdir(), `mdf-draft-budget-${Date.now()}.json`);
    try {
      const result = await draftLyrics(
        makeContext({
          OPENROUTER_API_KEY: "test-key",
          LYRICS_JURY: "off",
          LYRICS_DAILY_CAP: "50",
          LYRICS_STATE_FILE: budgetFile,
          SUPABASE_URL: "http://127.0.0.1:45621",
          SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
        }),
      );
      expect(result.versionStatus).toBe("lyrics_review");
      expect(result.patch?.lyric_pack).toMatchObject({
        title: "Estate sul mare",
      });
    } finally {
      rmSync(budgetFile, { force: true });
    }
  });
});
