import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

const variables: Record<string, string> = {
  ffmpeg: "MDF_FFMPEG",
  ffprobe: "MDF_FFPROBE",
  "yt-dlp": "MDF_YTDLP",
  "chrome-headless-shell": "REMOTION_BROWSER",
};

export function mediaTool(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (command === "node") return process.execPath;
  const variable = variables[command];
  if (isAbsolute(command)) return command;
  const configured = variable ? env[variable] : undefined;
  const filename = command + (process.platform === "win32" ? ".exe" : "");
  const candidates = configured
    ? [configured]
    : variable && env.MDF_DESKTOP === "1"
      ? []
      : (env.PATH ?? env.Path ?? "")
          .split(delimiter)
          .filter(isAbsolute)
          .map((dir) => join(dir, filename));
  for (const candidate of candidates) {
    if (!isAbsolute(candidate)) continue;
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      /* Continue searching the configured PATH. */
    }
  }
  throw new Error("missing_media_tool:" + command);
}

export function desktopMediaPreflight(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.MDF_DESKTOP !== "1") return;
  const missing = Object.keys(variables).filter((command) => {
    try {
      mediaTool(command, env);
      return false;
    } catch {
      return true;
    }
  });
  if (missing.length)
    throw new Error("missing_media_tool:" + missing.join(", "));
}
