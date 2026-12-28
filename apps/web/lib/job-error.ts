import {
  desktopFeatureReason,
  KIE_SUBMISSION_UNKNOWN,
} from "@mellodifai/shared";
import { editErrorCode } from "./edit-error";
import { st } from "./studio/i18n";

// Maps raw worker errors to plain localized messages and strips any filesystem paths
// so users never see ENOENT dumps or local directory paths on screen.
// An unquoted Windows path can contain spaces. Its next whitespace is not a
// reliable boundary, so discard the rest of that diagnostic field.
const WINDOWS_PATH_RE = /(?:[a-z]:[\\/]|\\\\)[^"\r\n]*/giu;
const POSIX_PATH_RE =
  /(^|[\s('"])\/(?:Users|home|var|tmp|opt|etc|app|srv|mnt|usr|private|Volumes|root|data)\/[^\s'",;)\]}]+/gu;

const ENV_VAR_RE = /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/gu;

export function stripFilePaths(text: string): string {
  return text
    .replace(WINDOWS_PATH_RE, "")
    .replace(POSIX_PATH_RE, "$1")
    .replace(ENV_VAR_RE, "")
    .replace(/['"`]\s*['"`]/gu, "")
    .replace(/,\s*open\s*$/iu, "")
    .replace(/\s{2,}/gu, " ")
    .trim();
}

export type FormatJobErrorOptions = {
  isDesktop?: boolean;
  customEngineFolder?: boolean;
};

export function formatJobError(
  raw: string,
  lang: "it" | "en",
  options?: FormatJobErrorOptions,
): string {
  const text = raw.trim();
  const edit = editErrorCode(text);
  if (edit) return st(lang, `vedit.${edit}`);
  if (!text) return "";
  const feature = /^desktop_feature:(\w+)$/u.exec(text)?.[1];
  if (feature) return desktopFeatureReason(feature, lang) ?? "";
  const bundled = options?.isDesktop && !options.customEngineFolder;
  if (
    text === KIE_SUBMISSION_UNKNOWN ||
    /kie submission state unknown|Non so se kie ha ricevuto la richiesta|outcome unknown, .*until checked on the kie dashboard/iu.test(
      text,
    )
  )
    return lang === "it"
      ? "Esito dell’invio incerto. Controlla la dashboard di kie prima di riprovare."
      : "Submission outcome unknown. Check the kie dashboard before trying again.";
  if (bundled && /outcome unknown/iu.test(text))
    return lang === "it"
      ? "Esito dell’invio incerto. Verifica sul sito del servizio prima di riprovare."
      : "Submission outcome unknown. Check the service before trying again.";
  const tool =
    /missing_media_tool:([a-z0-9-]+(?:, [a-z0-9-]+)*)/iu.exec(text)?.[1] ??
    /spawn .*?(ffprobe|ffmpeg|yt-dlp|python)(?:\.exe)? ENOENT/iu.exec(
      text,
    )?.[1] ??
    (/manca il Chrome per i video/iu.test(text)
      ? "chrome-headless-shell"
      : undefined);
  if (tool && !bundled)
    return lang === "it"
      ? `Strumenti multimediali mancanti: ${tool}. Ferma e riapri MellodifAI per ripetere la preparazione dei componenti.`
      : `Missing media tools: ${tool}. Stop and reopen MellodifAI to retry component preparation.`;
  const component =
    /Missing required (component|Python environment): ([\w./, -]+)/iu.exec(
      text,
    );
  if (bundled && (tool || component))
    return lang === "it"
      ? "Mancano alcuni componenti multimediali. Ferma e riapri MellodifAI per ripetere la preparazione."
      : "Some media components are missing. Stop and reopen MellodifAI to retry preparation.";
  if (component?.[2]) {
    const name = component[2].split("/").at(-1)?.trim();
    if (component[1] === "Python environment")
      return lang === "it"
        ? `Pacchetti Python mancanti: ${name}.`
        : `Missing Python packages: ${name}.`;
    return lang === "it"
      ? `Componente richiesto mancante: ${name}.`
      : `Missing required component: ${name}.`;
  }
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

  if (/\bRemotion\b.*(?:exited|failed)/iu.test(text))
    return lang === "it"
      ? "Il motore video si è fermato. Consulta il registro del worker per i dettagli."
      : "The video engine stopped. See the worker log for details.";

  if (
    /missing_engine_files|\bENOENT\b|no such file or directory|MODULE_NOT_FOUND|Cannot find module/iu.test(
      text,
    )
  ) {
    if (options?.customEngineFolder === true) {
      return lang === "it"
        ? "Mancano alcuni file nella cartella del motore che hai scelto. Controlla la cartella in «Le tue chiavi» (o rimuovi la voce per usare il motore incluso), poi ferma e riapri MellodifAI."
        : "Required files are missing in the custom engine folder you chose. Check the folder in 'Le tue chiavi' (or remove the setting to use the bundled engine), then stop and reopen MellodifAI.";
    }
    return lang === "it"
      ? "Mancano alcuni file del motore delle canzoni su questo PC. Ferma e riapri MellodifAI; se il problema resta, esegui di nuovo il programma di installazione (i tuoi dati restano al sicuro)."
      : "Required song engine files are missing on this PC. Stop and reopen MellodifAI; if the problem persists, run the installer again (your data stays safe).";
  }

  if (/^cap_exceeded$/iu.test(text)) {
    return lang === "it"
      ? "Limite di spesa raggiunto. Riprova più tardi o controlla i limiti configurati."
      : "Spending limit reached. Try again later or check your configured limits.";
  }

  if (
    /kie_insufficient_credits|HTTP 402|credits insufficient|balance [\d.]+ credits < [\d.]+ needed/iu.test(
      text,
    )
  )
    return lang === "it"
      ? "Crediti kie insufficienti."
      : "Insufficient kie credits.";

  if (/HTTP 429|kie_rate_limited/iu.test(text))
    return lang === "it"
      ? "Troppe richieste a kie. Riprova più tardi."
      : "Too many requests to kie. Try again later.";
  if (
    /node(?:\.exe)? exited \d/iu.test(text) ||
    (bundled &&
      /\b(?:python|ffmpeg|ffprobe|yt-dlp|librosa|numpy|demucs|pytorch|remotion|comfyui|whisper|beat_this|LaBSE|Pillow|Bash|Chrome-headless-shell)\b|\b[\w.-]+\.(?:py|exe|js|mjs|sh|wav|mp[34]|json|txt|dll)\b/iu.test(
        text,
      ))
  )
    return lang === "it"
      ? "Elaborazione interrotta. Consulta il registro del worker."
      : "The processing stopped. See the worker log for details.";
  const sanitized = stripFilePaths(text);
  if (!sanitized) {
    return lang === "it"
      ? "Si è verificato un errore durante l'elaborazione. Riprova."
      : "An error occurred while processing this stage. Please try again.";
  }
  return sanitized;
}
