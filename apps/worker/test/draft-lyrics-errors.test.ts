import { describe, expect, it, vi } from "vitest";
import { InMemoryDb } from "../src/db.js";
import type { Engine } from "../src/engine.js";
import type { StageContext } from "../src/loop.js";
import { draftLyrics } from "../src/stages/draft-lyrics.js";
import type { Storage } from "../src/storage.js";

const readFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: readFileMock };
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

  it("maps ENOENT on missing engine template files to missing_engine_files without any file path", async () => {
    readFileMock.mockRejectedValue(
      Object.assign(
        new Error(
          "ENOENT: no such file or directory, open 'E:\\MellodifAI-App\\data\\engine\\versions\\it\\lyrics.txt'",
        ),
        { code: "ENOENT" },
      ),
    );
    let caught: Error | undefined;
    try {
      await draftLyrics(
        makeContext({
          OPENROUTER_API_KEY: "test-key",
          SUPABASE_URL: "http://127.0.0.1:45621",
          SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
        }),
      );
    } catch (error) {
      caught = error as Error;
    }
    expect(caught?.message).toBe("missing_engine_files");
    expect(caught?.message).not.toContain("E:\\");
    expect(caught?.message).not.toContain("lyrics.txt");
  });
});
