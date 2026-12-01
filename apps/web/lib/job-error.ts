// Maps raw worker errors to plain localized messages and strips any filesystem paths
// so users never see ENOENT dumps or local directory paths on screen.
const WINDOWS_PATH_RE = /(?:[A-Za-z]:[\\/]|\\\\[^\s'"]+[\\/])[^\s'",;)\]}]+/gu;
const POSIX_PATH_RE =
  /(^|[\s('"])\/(?:Users|home|var|tmp|opt|etc|app|srv|mnt|usr|private|Volumes|root|data)\/[^\s'",;)\]}]+/gu;

export function stripFilePaths(text: string): string {
  return text
    .replace(WINDOWS_PATH_RE, "")
    .replace(POSIX_PATH_RE, "$1")
    .replace(/['"`]\s*['"`]/gu, "")
    .replace(/,\s*open\s*$/iu, "")
    .replace(/\s{2,}/gu, " ")
    .trim();
}

export function formatJobError(raw: string, lang: "it" | "en"): string {
  const text = raw.trim();
  if (!text) return "";

  if (
    /OPENROUTER_API_KEY|LYRICS_OPENROUTER_KEY|missing_key:openrouter/iu.test(
      text,
    )
  ) {
    return lang === "it"
      ? "Manca la chiave OpenRouter per la bozza dei testi. Aggiungila in Le tue chiavi e riavvia MellodifAI, poi riprova."
      : "Your OpenRouter key is missing for the lyric draft. Add it in Your keys and restart MellodifAI, then try again.";
  }

  if (/KIE_API_KEY|missing_key:kie/iu.test(text)) {
    return lang === "it"
      ? "Manca la chiave kie per generare la canzone con Suno. Aggiungila in Le tue chiavi e riavvia MellodifAI, poi riprova."
      : "Your kie key is missing for Suno generation. Add it in Your keys and restart MellodifAI, then try again.";
  }

  if (/GROQ_API_KEY|missing_key:groq/iu.test(text)) {
    return lang === "it"
      ? "Manca la chiave Groq per la trascrizione audio. Aggiungila in Le tue chiavi e riavvia MellodifAI, poi riprova."
      : "Your Groq key is missing for audio transcription. Add it in Your keys and restart MellodifAI, then try again.";
  }

  if (
    /missing_engine_files|\bENOENT\b|no such file or directory|MODULE_NOT_FOUND|Cannot find module/iu.test(
      text,
    )
  ) {
    return lang === "it"
      ? "Mancano i file del motore delle canzoni su questo PC. Apri «Le tue chiavi» dal menu Start, imposta MELLODIFAI_ENGINE_ROOT sulla cartella del tuo motore, poi ferma e riapri MellodifAI."
      : 'Required song engine files are missing on this PC. Open "Your keys" from the Start menu, set MELLODIFAI_ENGINE_ROOT to your engine folder, then stop and reopen MellodifAI.';
  }

  if (/^cap_exceeded$/iu.test(text)) {
    return lang === "it"
      ? "Limite di spesa raggiunto. Riprova più tardi o controlla i limiti configurati."
      : "Spending limit reached. Try again later or check your configured limits.";
  }

  const sanitized = stripFilePaths(text);
  if (!sanitized) {
    return lang === "it"
      ? "Si è verificato un errore durante l'elaborazione. Riprova."
      : "An error occurred while processing this stage. Please try again.";
  }
  return sanitized;
}
