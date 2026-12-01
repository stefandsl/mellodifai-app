// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  isDesktopApp,
  missingKeysForEngine,
  missingKeysMessage,
  parseWorkerKeys,
  requiredKeysForEngine,
  resolveProviderKeys,
} from "./provider-keys";

describe("provider-keys", () => {
  it("knows which keys each engine needs", () => {
    expect(requiredKeysForEngine("kie")).toEqual(["openrouter", "kie"]);
    expect(requiredKeysForEngine("ace-step")).toEqual(["openrouter"]);
    expect(requiredKeysForEngine("yue2")).toEqual(["openrouter"]);
  });

  it("computes missing keys per engine from boolean server status", () => {
    expect(
      missingKeysForEngine("kie", { openrouter: false, kie: false }),
    ).toEqual(["openrouter", "kie"]);
    expect(
      missingKeysForEngine("kie", { openrouter: true, kie: false }),
    ).toEqual(["kie"]);
    expect(
      missingKeysForEngine("ace-step", { openrouter: true, kie: false }),
    ).toEqual([]);
    expect(
      missingKeysForEngine("yue2", { openrouter: false, kie: true }),
    ).toEqual(["openrouter"]);
    expect(missingKeysForEngine("kie", null)).toEqual([]);
  });

  it("reads boolean flags from worker engines or env without exposing values", () => {
    expect(parseWorkerKeys({ keys: { openrouter: true, kie: false } })).toEqual(
      { openrouter: true, kie: false },
    );
    expect(
      parseWorkerKeys({ keys: { openrouter: "sk-secret", kie: true } }),
    ).toBeNull();
    expect(
      resolveProviderKeys(
        { keys: { openrouter: false, kie: false } },
        { WORKER_FAKE: "1" },
      ),
    ).toEqual({ openrouter: false, kie: false });
    expect(
      resolveProviderKeys({}, { MDF_KEY_OPENROUTER: "0", MDF_KEY_KIE: "1" }),
    ).toEqual({ openrouter: false, kie: true });
    expect(resolveProviderKeys({}, { WORKER_FAKE: "1" })).toEqual({
      openrouter: true,
      kie: true,
    });
    expect(resolveProviderKeys({}, {})).toBeNull();
    expect(isDesktopApp({ MDF_DESKTOP: "1" })).toBe(true);
    expect(isDesktopApp({})).toBe(false);
  });

  it("formats plain Italian and English messages naming the missing keys", () => {
    const itBoth = missingKeysMessage("it", ["openrouter", "kie"], "kie");
    expect(itBoth).toContain("OpenRouter");
    expect(itBoth).toContain("kie");
    expect(itBoth).toContain("Le tue chiavi");
    expect(itBoth).not.toMatch(/[A-Z_]{4,}=/u);

    const enBoth = missingKeysMessage("en", ["openrouter", "kie"], "kie");
    expect(enBoth).toContain("OpenRouter");
    expect(enBoth).toContain("kie");
    expect(enBoth).toContain("Your keys");
  });
});
