// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  isDesktopApp,
  keyNoticeAudience,
  missingKeysForEngine,
  missingKeysMessage,
  parseWorkerCustomEngine,
  parseWorkerKeys,
  requiredKeysForEngine,
  resolveCustomEngineFolder,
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
    expect(parseWorkerCustomEngine({ customEngine: true })).toBe(true);
    expect(parseWorkerCustomEngine({ customEngine: false })).toBe(false);
    expect(parseWorkerCustomEngine({ customEngine: "yes" })).toBeNull();
    expect(
      resolveCustomEngineFolder(
        { customEngine: true },
        { MDF_CUSTOM_ENGINE: "0" },
      ),
    ).toBe(true);
    expect(resolveCustomEngineFolder({}, { MDF_CUSTOM_ENGINE: "1" })).toBe(
      true,
    );
    expect(resolveCustomEngineFolder({}, {})).toBe(false);
  });

  it("formats plain Italian and English messages per audience (Finding 6)", () => {
    expect(keyNoticeAudience({ desktop: true, isAdmin: true })).toBe(
      "desktop-admin",
    );
    expect(keyNoticeAudience({ desktop: false, isAdmin: true })).toBe(
      "server-admin",
    );
    expect(keyNoticeAudience({ desktop: true, isAdmin: false })).toBe("member");
    expect(keyNoticeAudience({ desktop: false, isAdmin: false })).toBe(
      "member",
    );

    const desktopIt = missingKeysMessage(
      "it",
      ["openrouter", "kie"],
      "kie",
      "desktop-admin",
    );
    expect(desktopIt).toContain("OpenRouter");
    expect(desktopIt).toContain("kie");
    expect(desktopIt).toContain("Le tue chiavi");
    expect(desktopIt).not.toMatch(/[A-Z_]{4,}=/u);

    const desktopEn = missingKeysMessage(
      "en",
      ["openrouter", "kie"],
      "kie",
      "desktop-admin",
    );
    expect(desktopEn).toContain("OpenRouter");
    expect(desktopEn).toContain("kie");
    expect(desktopEn).toContain("Your keys");

    const serverIt = missingKeysMessage(
      "it",
      ["openrouter", "kie"],
      "kie",
      "server-admin",
    );
    expect(serverIt).toContain("OpenRouter");
    expect(serverIt).toContain("kie");
    expect(serverIt).toContain("server");
    expect(serverIt).not.toContain("Le tue chiavi");

    const serverEn = missingKeysMessage(
      "en",
      ["openrouter", "kie"],
      "kie",
      "server-admin",
    );
    expect(serverEn).toContain("server worker");
    expect(serverEn).not.toContain("Your keys");

    const memberIt = missingKeysMessage(
      "it",
      ["openrouter", "kie"],
      "kie",
      "member",
    );
    expect(memberIt).toContain("amministratore");
    expect(memberIt).not.toContain("Le tue chiavi");
    expect(memberIt).not.toContain("OpenRouter");

    const memberEn = missingKeysMessage(
      "en",
      ["openrouter", "kie"],
      "kie",
      "member",
    );
    expect(memberEn).toContain("administrator");
    expect(memberEn).not.toContain("Your keys");
  });
});
