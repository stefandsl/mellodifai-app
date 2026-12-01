import { describe, expect, it } from "vitest";
import { formatJobError, stripFilePaths } from "./job-error";

describe("formatJobError", () => {
  it("maps raw ENOENT engine file errors to plain localized copy without file paths", () => {
    const raw =
      "ENOENT: no such file or directory, open 'E:\\MellodifAI-App\\data\\engine\\versions\\it\\lyrics.txt'";
    const itMsg = formatJobError(raw, "it");
    expect(itMsg).toContain("file del motore");
    expect(itMsg).not.toContain("ENOENT");
    expect(itMsg).not.toContain("E:\\");
    expect(itMsg).not.toContain("lyrics.txt");

    const enMsg = formatJobError(raw, "en");
    expect(enMsg).toContain("engine files");
    expect(enMsg).not.toContain("E:\\");
  });

  it("maps missing_engine_files and missing API key errors in Italian and English", () => {
    expect(formatJobError("missing_engine_files", "it")).toContain(
      "Le tue chiavi",
    );
    expect(formatJobError("OPENROUTER_API_KEY is not set", "it")).toContain(
      "OpenRouter",
    );
    expect(formatJobError("OPENROUTER_API_KEY is not set", "en")).toContain(
      "OpenRouter",
    );
    expect(
      formatJobError("KIE_API_KEY is not set on this worker", "it"),
    ).toContain("kie");
    expect(
      formatJobError("KIE_API_KEY is not set on this worker", "en"),
    ).toContain("kie");
  });

  it("strips Windows and POSIX file paths from unexpected errors", () => {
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
  });
});
