import { AUTH_ORIGINS } from "../../../../ops/lib/auth-origins";

export function publicUrl(path: string): string {
  return new URL(path, process.env.SITE_URL || AUTH_ORIGINS.prod.siteUrl).href;
}
