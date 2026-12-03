import { describe, expect, it } from "vitest";
import { formatJobError, stripFilePaths } from "./job-error";

const ENV_OR_UPPER_TOKEN = /[A-Z][A-Z0-9_]{3,}/u;
const FILE_PATH =
  /(?:[A-Za-z]:[\\/]|\\\\[^\s'"]+[\\/]|\/(?:Users|home|var|tmp|opt|etc|app|srv|mnt|usr|private|Volumes|root|data)\/)/u;

function assertNoDeveloperInternals(message: string) {
  expect(message).not.toMatch(ENV_OR_UPPER_TOKEN);
  expect(message).not.toMatch(FILE_PATH);
}

describe("formatJobError", () => {
  it("maps raw ENOENT and missing engine module errors to plain localized copy with no env vars or file paths (Finding 1)", () => {
    const raw =
      "ENOENT: no such file or directory, open 'E:\\MellodifAI-App\\data\\engine\\versions\\it\\lyrics.txt'";
    const itMsg = formatJobError(raw, "it");
    expect(itMsg).toContain("file del motore");
    expect(itMsg).toContain("programma di installazione");
    expect(itMsg).not.toContain("lyrics.txt");
    assertNoDeveloperInternals(itMsg);

    const enMsg = formatJobError(raw, "en");
    expect(enMsg).toContain("engine files");
    expect(enMsg).toContain("installer");
    assertNoDeveloperInternals(enMsg);

    const missingMod = formatJobError(
      "Error: Cannot find module 'E:\\MellodifAI-App\\data\\engine\\tools\\kie.mjs'",
      "it",
    );
    expect(missingMod).toContain("file del motore");
    expect(missingMod).not.toContain("kie.mjs");
    assertNoDeveloperInternals(missingMod);
  });

  it("tells the owner to check their chosen engine folder instead of reinstalling when a custom engine folder is active (T53 item 4)", () => {
    const raw =
      "ENOENT: no such file or directory, open 'F:\\MyEngine\\versions\\it\\lyrics.txt'";
    const itCustom = formatJobError(raw, "it", { customEngineFolder: true });
    expect(itCustom).toContain("cartella del motore che hai scelto");
    expect(itCustom).toContain("Le tue chiavi");
    expect(itCustom).not.toContain("programma di installazione");
    expect(itCustom).not.toContain("MyEngine");
    assertNoDeveloperInternals(itCustom);

    const enCustom = formatJobError(raw, "en", { customEngineFolder: true });
    expect(enCustom).toContain("custom engine folder");
    expect(enCustom).toContain("Le tue chiavi");
    expect(enCustom).not.toContain("installer");
    expect(enCustom).not.toContain("MyEngine");
    assertNoDeveloperInternals(enCustom);

    // Without customEngineFolder: true, an unwired marker suffix does not switch to custom-folder copy.
    const withoutOption = formatJobError("missing_engine_files:custom", "it");
    expect(withoutOption).toContain("programma di installazione");
    expect(withoutOption).not.toContain("cartella del motore che hai scelto");
    assertNoDeveloperInternals(withoutOption);
  });

  it("maps missing_engine_files, API key errors, and cap_exceeded without leaking env vars or paths", () => {
    const samples: Array<[string, "it" | "en", string]> = [
      ["missing_engine_files", "it", "file del motore"],
      ["missing_engine_files", "en", "engine files"],
      ["OPENROUTER_API_KEY is not set", "it", "OpenRouter"],
      ["OPENROUTER_API_KEY is not set", "en", "OpenRouter"],
      ["KIE_API_KEY is not set on this worker", "it", "kie"],
      ["KIE_API_KEY is not set on this worker", "en", "kie"],
      ["GROQ_API_KEY is not set", "it", "Groq"],
      ["GROQ_API_KEY is not set", "en", "Groq"],
      ["cap_exceeded", "it", "Limite di spesa"],
      ["cap_exceeded", "en", "Spending limit"],
    ];
    for (const [raw, lang, expected] of samples) {
      const formatted = formatJobError(raw, lang);
      expect(formatted).toContain(expected);
      assertNoDeveloperInternals(formatted);
    }
  });

  it("strips Windows paths, POSIX paths, and env variable names from unexpected errors", () => {
    const win = stripFilePaths(
      "Failed reading E:\\MellodifAI-App\\data\\tmp\\song.wav during render",
    );
    expect(win).not.toContain("E:\\");
    expect(win).not.toContain("song.wav");

    const posix = stripFilePaths(
      "Cannot read /Users/alice/mellodifai/engine/versions/it/lyrics.txt right now",
    );
    expect(posix).not.toContain("/Users/");
    expect(posix).not.toContain("lyrics.txt");

    const envLeak = formatJobError(
      "Unexpected error while checking MELLODIFAI_ENGINE_ROOT config",
      "it",
    );
    assertNoDeveloperInternals(envLeak);
  });
});

it("names a missing media tool in both languages and keeps renderer paths private", () => {
  for (const lang of ["it", "en"] as const) {
    expect(formatJobError("spawn ffprobe ENOENT", lang)).toContain("ffprobe");
    expect(
      formatJobError(
        "Missing required Python environment: librosa, numpy",
        lang,
      ),
    ).toContain(
      lang === "it"
        ? "Pacchetti Python mancanti: librosa, numpy"
        : "Missing Python packages: librosa, numpy",
    );
    const error = formatJobError("C:/Program Files/node.exe exited 2", lang);
    expect(error).not.toMatch(/Program Files|node.exe|exited 2/);
  }
});

it.each([
  ["node exited 1\ntools/kie.mjs KIE_API_KEY missing", "kie key"],
  ["node exited 2\ntools/kie.mjs HTTP 402 Credits insufficient", "credits"],
  ["node exited 2\nRemotion renderer failed", "video engine"],
  ["Remotion exited 1: ENOENT", "video engine"],
  ["Remotion exited 1: Cannot find module render.js", "video engine"],
  [
    "node exited 2\nbalance 5 credits < 12 needed for one call: top up at kie.ai first",
    "credits",
  ],
  [
    "node exited 2\nError: HTTP 429 /api/v1/chat/credit: too many requests",
    "later",
  ],
  ["kie_insufficient_credits", "credits."],
  ["kie_rate_limited", "later"],
  ["node exited 2", "processing"],
])("explains the subprocess failure %s", (error, expected) => {
  expect(formatJobError(error, "en")).toContain(expected);
});

it.each([
  String.raw`C:\Users\Mario Rossi\x.wav`,
  String.raw`C:\Users\Mario Rossi\take one.wav`,
])("removes complete paths containing spaces: %s", (path) => {
  expect(stripFilePaths(`Cannot read ${path} during render`)).toBe(
    "Cannot read",
  );
});
