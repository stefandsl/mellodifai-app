import type { SongEngine } from "@mellodifai/shared";

export type ProviderKey = "openrouter" | "kie";

export type ProviderKeyStatus = {
  openrouter: boolean;
  kie: boolean;
};

// Every song starts with draft_lyrics (OpenRouter); Suno (kie) also needs kie for audio.
// Local engines (ACE-Step, YuE2) synthesize audio on this PC and do not need a kie key.
export function requiredKeysForEngine(
  engine: SongEngine,
): readonly ProviderKey[] {
  return engine === "kie" ? ["openrouter", "kie"] : ["openrouter"];
}

export function missingKeysForEngine(
  engine: SongEngine,
  status: ProviderKeyStatus | null,
): ProviderKey[] {
  if (!status) return [];
  return requiredKeysForEngine(engine).filter((key) => !status[key]);
}

// Reads boolean key presence published by the worker in workers.engines.keys.
export function parseWorkerKeys(raw: unknown): ProviderKeyStatus | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const keys = (raw as Record<string, unknown>).keys;
  if (typeof keys !== "object" || keys === null || Array.isArray(keys))
    return null;
  const openrouter = (keys as Record<string, unknown>).openrouter;
  const kie = (keys as Record<string, unknown>).kie;
  if (typeof openrouter !== "boolean" || typeof kie !== "boolean") return null;
  return { openrouter, kie };
}

export function isDesktopApp(
  env: Record<string, string | undefined> = typeof process !== "undefined"
    ? process.env
    : {},
): boolean {
  return env.MDF_DESKTOP === "1";
}

// Resolves server-side provider key presence without ever reading or exposing key values.
export function resolveProviderKeys(
  workerEngines: unknown,
  env: Record<string, string | undefined> = typeof process !== "undefined"
    ? process.env
    : {},
): ProviderKeyStatus | null {
  const reported = parseWorkerKeys(workerEngines);
  if (reported) return reported;
  if (
    env.MDF_KEY_OPENROUTER === "0" ||
    env.MDF_KEY_OPENROUTER === "1" ||
    env.MDF_KEY_KIE === "0" ||
    env.MDF_KEY_KIE === "1"
  ) {
    return {
      openrouter: env.MDF_KEY_OPENROUTER === "1",
      kie: env.MDF_KEY_KIE === "1",
    };
  }
  if (env.WORKER_FAKE === "1") return { openrouter: true, kie: true };
  return null;
}

export function missingKeysMessage(
  lang: "it" | "en",
  missing: readonly ProviderKey[],
  engine: SongEngine = "kie",
): string {
  const needsOpenRouter = missing.includes("openrouter");
  const needsKie = missing.includes("kie");
  if (lang === "it") {
    if (needsOpenRouter && needsKie)
      return "Per creare con Suno mancano la chiave OpenRouter (per la bozza dei testi) e la chiave kie (per Suno). Aggiungile in Le tue chiavi e riavvia MellodifAI.";
    if (needsOpenRouter)
      return engine === "kie"
        ? "Manca la chiave OpenRouter (serve per la bozza dei testi). Aggiungila in Le tue chiavi e riavvia MellodifAI."
        : "Manca la chiave OpenRouter (serve per la bozza dei testi). Aggiungila in Le tue chiavi e riavvia MellodifAI.";
    if (needsKie)
      return "Manca la chiave kie (serve per generare la canzone con Suno). Aggiungila in Le tue chiavi e riavvia MellodifAI.";
    return "";
  }
  if (needsOpenRouter && needsKie)
    return "Creating with Suno requires your OpenRouter key (for the lyric draft) and your kie key (for Suno). Add them in Your keys and restart MellodifAI.";
  if (needsOpenRouter)
    return "Your OpenRouter key is missing (needed for the lyric draft). Add it in Your keys and restart MellodifAI.";
  if (needsKie)
    return "Your kie key is missing (needed for Suno). Add it in Your keys and restart MellodifAI.";
  return "";
}
