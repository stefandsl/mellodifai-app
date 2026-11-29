// Both the web process and its edge use this runtime switch.
export function publicSiteEnabled(): boolean {
  return process.env.MDF_PUBLIC_SITE !== "0";
}
