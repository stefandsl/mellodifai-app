import { readFileSync } from "node:fs";

export function publicSiteEnabled(): boolean {
  const file = process.env.MDF_PUBLIC_SITE_FILE;
  if (file) {
    try {
      return (
        readFileSync(/* turbopackIgnore: true */ file, "utf8").trim() === "1"
      );
    } catch {
      return false;
    }
  }
  return process.env.MDF_PUBLIC_SITE === "1";
}
