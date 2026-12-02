// Shared by stack rendering and Next without importing filesystem tooling into Next.
function testEdgeOrigin(): string {
  const port = Number(process.env.E2E_EDGE_PORT ?? 3212);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("Invalid E2E_EDGE_PORT");
  return `http://127.0.0.1:${port}`;
}

export const AUTH_ORIGINS = {
  dev: {
    issuer: null,
    siteUrl: "http://127.0.0.1:3001",
    redirectUrls: ["http://127.0.0.1:3001/**", "http://localhost:3001/**"],
    emailSentPerHour: 2,
  },
  e2e: {
    issuer: `${testEdgeOrigin()}/oauth`,
    siteUrl: "http://127.0.0.1:3210",
    redirectUrls: ["http://127.0.0.1:3210/**", `${testEdgeOrigin()}/**`],
    emailSentPerHour: 100,
  },
  ci: {
    issuer: `${testEdgeOrigin()}/oauth`,
    siteUrl: "http://127.0.0.1:3210",
    redirectUrls: ["http://127.0.0.1:3210/**", `${testEdgeOrigin()}/**`],
    emailSentPerHour: 100,
  },
  // The Windows desktop app: one owner, PAT-only MCP, no OAuth service.
  desktop: {
    issuer: null,
    siteUrl: "http://127.0.0.1:46300",
    redirectUrls: ["http://127.0.0.1:46300/**", "http://localhost:46300/**"],
    emailSentPerHour: 2,
  },
  prod: {
    issuer: "https://app.mellodifai.com/oauth",
    siteUrl: "https://app.mellodifai.com",
    redirectUrls: [
      "https://app.mellodifai.com/**",
      "http://127.0.0.1:3000/**",
      "http://localhost:3000/**",
    ],
    emailSentPerHour: 30,
  },
};

/** Hourly email-send limit matching GoTrue's auth.rate_limit.email_sent for the site. */
export function emailSentLimitForSite(siteUrl: string | undefined): number {
  const match = Object.values(AUTH_ORIGINS).find(
    (origin) => origin.siteUrl === siteUrl,
  );
  return match?.emailSentPerHour ?? AUTH_ORIGINS.prod.emailSentPerHour;
}

// Stacks whose worker runs the owner's real (paid) engines. Tests never target them.
export const OWNER_STACK_PORTS = ["44321", "44322", "46321", "46322"];

/** Native desktop Mailpit web UI port (single source shared with ENV_TABLE.desktop.ports.inbucket). */
export const DESKTOP_MAILPIT_PORT = 46324;

/** Dev and the desktop app expose PAT-only MCP without an OAuth service. */
export function patOnlySite(siteUrl: string | undefined): boolean {
  return (
    siteUrl === AUTH_ORIGINS.dev.siteUrl ||
    siteUrl === AUTH_ORIGINS.desktop.siteUrl
  );
}

// Shared by bearer resolution, protected-resource metadata and the auth service.
export function mcpResource(siteUrl: string | undefined): string {
  if (patOnlySite(siteUrl)) return new URL("/api/mcp", siteUrl).href;
  const env = Object.values(AUTH_ORIGINS).find(
    (value) => value.siteUrl === siteUrl,
  );
  if (!env?.issuer)
    throw new Error("SITE_URL must select an OAuth stack origin");
  return new URL("/api/mcp", env.issuer).href;
}
