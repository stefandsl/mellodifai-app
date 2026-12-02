import { spawn as nodeSpawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryDb } from "../src/db.js";
import { Engine, type Spawn } from "../src/engine.js";
import type { StageContext } from "../src/loop.js";
import type { Storage } from "../src/storage.js";
import { recordingLedger } from "./support/ledger.js";

const SHIPPED_ENGINE = fileURLToPath(new URL("../engine", import.meta.url));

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

describe("shipped desktop engine end-to-end (Finding 1)", () => {
  it("runs draftLyrics, generateSong (real tools/kie.mjs) and refreshBalance against the shipped engine folder", async () => {
    const kieCalls: string[] = [];
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      kieCalls.push(`${req.method} ${url.pathname}`);
      if (req.method === "GET" && url.pathname === "/api/v1/chat/credit") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 200, data: 120 }));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/v1/jobs/createTask") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ code: 200, data: { taskId: "task-shipped-1" } }),
        );
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/v1/jobs/recordInfo") {
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: 200,
            data: {
              state: "success",
              response: {
                data: [
                  {
                    id: "aud-1",
                    audio_url: `${base}/audio/1.mp3`,
                    duration: 30,
                    title: "Estate sul mare",
                  },
                  {
                    id: "aud-2",
                    audio_url: `${base}/audio/2.mp3`,
                    duration: 31,
                    title: "Estate sul mare",
                  },
                ],
              },
            },
          }),
        );
        return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/audio/")) {
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(Buffer.from("ID3fake-mp3-payload"));
        return;
      }
      if (
        req.method === "POST" &&
        url.pathname === "/api/v1/generate/get-timestamped-lyrics"
      ) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            code: 200,
            data: {
              alignedWords: [
                { word: "Estate", startS: 0.1, endS: 0.6 },
                { word: "sul", startS: 0.7, endS: 0.9 },
                { word: "mare", startS: 1.0, endS: 1.5 },
              ],
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const wsRoot = mkdtempSync(join(tmpdir(), "mdf-shipped-ws-"));
    const budgetFile = join(wsRoot, "budget.json");

    vi.stubEnv("MELLODIFAI_ENGINE_ROOT", SHIPPED_ENGINE);
    vi.stubEnv("KIE_API_BASE", `http://127.0.0.1:${port}`);
    vi.resetModules();

    try {
      const { draftLyrics } = await import("../src/stages/draft-lyrics.js");
      const { generateSong, refreshBalance } = await import(
        "../src/stages/generate-song.js"
      );

      // Stub only OpenRouter chat; real tools/kie.mjs runs as a real Node child process.
      const realFetch = globalThis.fetch;
      const generatedLyrics = make80LineLyrics("Estate sul mare");
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input.toString();
          if (url.includes("openrouter.ai")) {
            return new Response(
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
            );
          }
          return realFetch(input, init);
        }),
      );

      // Run real node processes (tools/kie.mjs), while stubbing only ffmpeg/ffprobe for CI-independent audio framing.
      const hybridSpawn: Spawn = (command, args, options) => {
        if (command === "ffmpeg") {
          const outArg = args.at(-1);
          if (outArg && outArg !== "-")
            writeFileSync(outArg, Buffer.from("ID3preview"));
          const child = Object.assign(new EventEmitter(), {
            stdout: new PassThrough(),
            stderr: new PassThrough(),
          });
          queueMicrotask(() => {
            if (outArg === "-") child.stdout.write(Buffer.alloc(16));
            child.stdout.end();
            child.stderr.end();
            child.emit("close", 0);
          });
          return child;
        }
        if (command === "ffprobe") {
          const child = Object.assign(new EventEmitter(), {
            stdout: new PassThrough(),
            stderr: new PassThrough(),
          });
          queueMicrotask(() => {
            child.stdout.end("1440000\n");
            child.stderr.end();
            child.emit("close", 0);
          });
          return child;
        }
        return nodeSpawn(command, args, options);
      };

      const ws = {
        root: wsRoot,
        versionsDir: join(wsRoot, "versions", "it"),
        outDir: join(wsRoot, "out", "it"),
        publicDir: join(wsRoot, "public"),
        renderDir: join(wsRoot, "render"),
      };
      for (const dir of Object.values(ws)) mkdirSync(dir, { recursive: true });

      const secrets = {
        values: {
          OPENROUTER_API_KEY: "test-openrouter-key",
          KIE_API_KEY: "test-kie-key",
          LYRICS_JURY: "off",
          LYRICS_DAILY_CAP: "50",
          LYRICS_STATE_FILE: budgetFile,
          WORKER_ID: "desktop-test",
          SUPABASE_URL: "http://127.0.0.1:45621",
          SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
        },
        redact: (s: string) => s,
      };
      const db = new InMemoryDb();
      const uploaded: string[] = [];
      const storage: Storage = {
        upload: async (path) => {
          uploaded.push(path);
        },
        download: async () => {},
      };
      const logs: string[] = [];
      const engine = new Engine({
        spawn: hybridSpawn,
        secrets,
        validateEntries: async () => true,
        log: async (line) => {
          logs.push(line);
        },
      }).withWorkspace(ws.root);

      const baseContext: StageContext = {
        job: {
          id: "job-1",
          version_id: "ver-1",
          stage: "draft_lyrics",
          status: "running",
          idempotency_key: "draft_lyrics:ver-1:1",
          attempts: 1,
        },
        version: {
          id: "ver-1",
          project_id: "proj-1",
          owner_id: "owner-1",
          lang: "it",
          status: "drafting",
          generation_count: 1,
        },
        project: {
          id: "proj-1",
          topic: "Una canzone pop allegra sul mare d'estate, 30 secondi",
          theme: "vbp",
          song_settings: { engine: "kie" },
        },
        ws,
        engine,
        storage,
        log: async (line) => {
          logs.push(line);
        },
        progress: async () => {},
        secrets,
        db,
        providerLedger: () => recordingLedger(),
        kieLedger: () => recordingLedger(),
        signal: new AbortController().signal,
      };

      // 1. Draft lyrics against the shipped engine reference files.
      const drafted = await draftLyrics(baseContext);
      expect(drafted.versionStatus).toBe("lyrics_review");
      expect(drafted.patch?.lyric_pack).toMatchObject({
        title: "Estate sul mare",
      });

      // 2. Generate song with real shipped tools/kie.mjs (job, generate, wait, lyrics-ts, credit).
      const generated = await generateSong({
        ...baseContext,
        job: {
          ...baseContext.job,
          id: "job-2",
          stage: "generate_song",
          idempotency_key: "generate_song:ver-1:1",
        },
        version: {
          ...baseContext.version,
          lyric_pack: drafted.patch?.lyric_pack,
        },
      });
      expect(generated.versionStatus).toBe("takes_review");
      expect(existsSync(join(ws.outDir, "job.json"))).toBe(true);
      expect(existsSync(join(ws.outDir, "task.json"))).toBe(true);
      expect(existsSync(join(ws.outDir, "aligned-take1.json"))).toBe(true);
      expect(existsSync(join(ws.outDir, "aligned-take2.json"))).toBe(true);
      expect(
        JSON.parse(readFileSync(join(ws.outDir, "job.json"), "utf8")).input
          .title,
      ).toBe("Estate sul mare");
      expect(db.takes).toHaveLength(2);
      expect(db.workers.find((w) => w.id === "desktop-test")?.kie_balance).toBe(
        120,
      );

      // 3. Standalone periodic balance check against the shipped engine folder.
      db.workers = [];
      await refreshBalance(baseContext);
      expect(db.workers.find((w) => w.id === "desktop-test")?.kie_balance).toBe(
        120,
      );
      expect(kieCalls).toContain("GET /api/v1/chat/credit");
      expect(kieCalls).toContain("POST /api/v1/jobs/createTask");
      expect(kieCalls).toContain("GET /api/v1/jobs/recordInfo");
      expect(kieCalls).toContain(
        "POST /api/v1/generate/get-timestamped-lyrics",
      );
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
      rmSync(wsRoot, { recursive: true, force: true });
    }
  });
});
