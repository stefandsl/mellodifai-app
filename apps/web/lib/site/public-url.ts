export function publicUrl(path: string): string {
  const origin = process.env.SITE_URL;
  if (!origin && process.env.NODE_ENV === "production")
    throw new Error("SITE_URL is required for production site metadata");
  return new URL(path, origin || "http://localhost").href;
}
