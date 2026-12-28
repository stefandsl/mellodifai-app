// Playwright overlays webServer.env on process.env before spawning. Node omits
// undefined entries, so mask inherited names as well as selecting server inputs.
export function maskedServerEnvironment(
  role: "auth" | "proxy" | "web",
): Record<string, undefined> {
  const allowed = new Set([
    "PATH",
    "PATHEXT",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "USERPROFILE",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "SYSTEMDRIVE",
    "TEMP",
    "TMP",
    "TMPDIR",
    "CI",
    "RUNNER_TEMP",
    "MELLODIFAI_ROOT",
    "PNPM_HOME",
    "COREPACK_HOME",
    "NPM_CONFIG_CACHE",
    "NPM_CONFIG_STORE_DIR",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
    "XDG_STATE_HOME",
    "XDG_CONFIG_HOME",
    ...(role !== "auth" ? ["MDF_PUBLIC_SITE", "MDF_PUBLIC_SITE_FILE"] : []),
    ...(role === "web"
      ? [
          "TEST_DB_URL",
          "SUPABASE_URL",
          "WORKER_FAKE",
          "MDF_DESKTOP",
          "MELLODIFAI_SIGNUP_OPEN",
          "MELLODIFAI_OWNER_EMAIL",
          "MELLODIFAI_TRUSTED_PROXY",
          "E2E_PORT",
          "E2E_EDGE_PORT",
          "NEXT_TELEMETRY_DISABLED",
          "MDF_STOCK_DIR",
          "SITE_STATIC_DIR",
          "SITE_STATIC_WEB_DIR",
          "SITE_TEXT_CAPTURE",
        ]
      : []),
  ]);
  return Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => !allowed.has(name.toUpperCase()))
      .map((name) => [name, undefined]),
  );
}
