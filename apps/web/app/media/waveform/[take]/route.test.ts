// @vitest-environment node

import { spawn } from "node:child_process";
import { expect, it, vi } from "vitest";
import { GET } from "./route";

vi.mock("node:child_process", () => ({
  spawn: vi.fn(() => {
    throw Error("test stop");
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { audio_preview_path: "sample" } }),
        }),
      }),
    }),
    storage: {
      from: () => ({
        createSignedUrl: async () => ({
          data: { signedUrl: "https://example.invalid/media" },
        }),
      }),
    },
  }),
}));
it("passes the installed ffmpeg to waveform extraction with no PATH", async () => {
  vi.stubEnv("MDF_FFMPEG", process.execPath);
  vi.stubEnv("PATH", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("sample")),
  );
  try {
    await GET(new Request("http://example.invalid"), {
      params: Promise.resolve({ take: "10000000-0000-4000-8000-000000000001" }),
    });
    expect(spawn).toHaveBeenCalledWith(
      process.execPath,
      expect.any(Array),
      expect.any(Object),
    );
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
