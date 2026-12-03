import { join } from "node:path";
import {
  desktopMediaPreflight,
  mediaTool,
} from "@mellodifai/shared/media-tools";
import { afterEach, expect, it, vi } from "vitest";
import { Engine } from "../src/engine.js";
import { preflightPaidJob, withJobTools } from "../src/job-tools.js";
import { KieClient } from "../src/providers/kie-client.js";
import type { Ledger } from "../src/providers/ledger.js";
import { paidCall } from "../src/providers/paid.js";

afterEach(() => vi.unstubAllEnvs());

function isolatedDesktop() {
  vi.stubEnv("MDF_DESKTOP", "1");
  for (const name of [
    "MDF_FFMPEG",
    "MDF_FFPROBE",
    "MDF_YTDLP",
    "REMOTION_BROWSER",
  ])
    vi.stubEnv(name, process.execPath);
  vi.stubEnv("PATH", "");
}

it("launches each configured media executable with an empty PATH", async () => {
  isolatedDesktop();
  const lines: string[] = [];
  const engine = new Engine({
    log: async (line) => {
      lines.push(line);
    },
  });
  for (const name of ["ffmpeg", "ffprobe", "yt-dlp", "chrome-headless-shell"]) {
    expect(mediaTool(name)).toBe(process.execPath);
    await engine.run(name, ["-e", "console.log('started')"]);
  }
  expect(lines).toEqual(["started", "started", "started", "started"]);
});

it("reports every missing desktop tool at startup and blocks spending if a tool disappears", async () => {
  isolatedDesktop();
  desktopMediaPreflight();
  const missing = join(process.execPath, "missing.exe");
  vi.stubEnv("MDF_FFPROBE", missing);
  vi.stubEnv("REMOTION_BROWSER", missing);
  const reason = "missing_media_tool:ffprobe, chrome-headless-shell";
  expect(desktopMediaPreflight()).toEqual(["ffprobe", "chrome-headless-shell"]);
  const open = vi.fn();
  const provider = vi.fn(async () => ({
    result: "sent",
    items: { credit: 1 },
  }));
  await expect(
    paidCall({ open } as unknown as Ledger, "test", { credits: 1 }, provider),
  ).rejects.toThrow(reason);
  expect(open).not.toHaveBeenCalled();
  expect(provider).not.toHaveBeenCalled();
});

it("refuses a real song job before the paid callback when its later audio tool is absent", async () => {
  isolatedDesktop();
  vi.stubEnv("MDF_FFMPEG", join(process.execPath, "missing.exe"));
  const provider = vi.fn(async () => ({
    result: "sent",
    items: { credit: 1 },
  }));
  const ledger = { open: vi.fn(), settle: vi.fn() } as unknown as Ledger;
  await expect(
    withJobTools("draft_lyrics", { video: "off" }, () =>
      paidCall(ledger, "draft", { credits: 1 }, provider),
    ),
  ).rejects.toThrow("missing_media_tool:ffmpeg");
  expect(provider).not.toHaveBeenCalled();
  expect(ledger.open).not.toHaveBeenCalled();
});

it("settles a reservation at zero if a tool disappears while the entry is opening", async () => {
  isolatedDesktop();
  const ledger = {
    open: vi.fn(async () => {
      vi.stubEnv("MDF_FFPROBE", join(process.execPath, "gone"));
      return "entry";
    }),
    settle: vi.fn(),
  };
  const submit = vi.fn(async () => ({ result: "sent", items: { credit: 2 } }));
  await expect(
    paidCall(ledger as unknown as Ledger, "test", { credit: 2 }, submit),
  ).rejects.toThrow("missing_media_tool:ffprobe");
  expect(ledger.settle).toHaveBeenCalledWith("entry", { credit: 0 }, 0);
  expect(submit).not.toHaveBeenCalled();
});

it("checks again immediately before launching a paid subprocess", async () => {
  isolatedDesktop();
  const spawn = vi.fn();
  const engine = new Engine({
    spawn,
    log: async () => {},
    validateEntries: async () => {
      vi.stubEnv("MDF_FFPROBE", join(process.execPath, "gone"));
      return true;
    },
  });
  await expect(
    engine.run("node", ["script.mjs"], {
      secretEnv: ["KIE_API_KEY"],
      entryIds: ["entry"],
    }),
  ).rejects.toThrow("missing_media_tool:ffprobe");
  expect(spawn).not.toHaveBeenCalled();
});

it("uses the configured Bash with no PATH and reports a missing interpreter", () => {
  isolatedDesktop();
  vi.stubEnv("MDF_BASH", process.execPath);
  expect(mediaTool("bash")).toBe(process.execPath);
  vi.stubEnv("MDF_BASH", join(process.execPath, "missing.exe"));
  expect(() => mediaTool("bash")).toThrow("missing_media_tool:bash");
});

it("checks Chrome before charging for a visualizer song", async () => {
  isolatedDesktop();
  vi.stubEnv("REMOTION_BROWSER", join(process.execPath, "gone"));
  await expect(
    withJobTools(
      "draft_lyrics",
      { engine: "ace-step", video: "visualizer" },
      preflightPaidJob,
    ),
  ).rejects.toThrow("missing_media_tool:chrome-headless-shell");
});
it("checks tools before a direct Kie task POST", async () => {
  isolatedDesktop();
  vi.stubEnv("MDF_FFPROBE", join(process.execPath, "gone"));
  const request = vi.fn();
  const client = new KieClient("test", request);
  await expect(client.createTask({ model: "test", input: {} })).rejects.toThrow(
    "missing_media_tool:ffprobe",
  );
  expect(request).not.toHaveBeenCalled();
});

it("checks configured Chrome for lyric timing", async () => {
  isolatedDesktop();
  vi.stubEnv("REMOTION_BROWSER", join(process.execPath, "gone"));
  await expect(withJobTools("timing", {}, preflightPaidJob)).rejects.toThrow(
    "missing_media_tool:chrome-headless-shell",
  );
});
