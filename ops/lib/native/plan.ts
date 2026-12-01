import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { composeEnvironment, renderCompose } from "../compose.js";
import { ENV_TABLE, redirectUrls, type StackEnv } from "../envs.js";
import type { StackSecrets } from "../stack-secrets.js";
import type { NativeTools } from "./build.js";
import { type GatewayConfig, HOP_HEADER } from "./gateway.js";
import { loopback, type NativeLayout } from "./layout.js";

export type DbLogins = Record<string, string>;

export interface ProcessSpec {
  id: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  dependsOn: string[];
  /** URL that answers 200 once the service can take requests. */
  ready: string;
  /** Credentials for a read-only request that proves database access. Never log. */
  readyHeaders?: Record<string, string>;
  /** Spawn with an IPC channel; closing it asks the process to stop. */
  ipc?: boolean;
}

export interface PlanInput {
  env: StackEnv;
  layout: NativeLayout;
  tools: NativeTools;
  /** Rendered supabase/config.toml of this stack. */
  toml: string;
  secrets: StackSecrets;
  logins: DbLogins;
  /** Gateway-to-service secret; Auth and Storage refuse requests without it. */
  hopSecret: string;
  /** MDF_SMTP_PASS for production, empty elsewhere. */
  smtp: Record<string, string>;
  /** Node and tsx entry used to run TypeScript from ops/. */
  tsx: { node: string; cli: string };
  opsDir: string;
}

/** The tsx CLI spawns a child but does not relay IPC disconnect. Load tsx
 * in the gateway itself so its supervisor owns the actual IPC endpoint. */
export function gatewayArgs(opsDir: string): string[] {
  return typescriptArgs(join(opsDir, "native-gateway.ts"));
}

/** Load in the owning process. The tsx CLI wrapper adds a Windows console and
 * a parent job lifetime between the detached caller and the actual service. */
export function typescriptArgs(entry: string): string[] {
  return [
    "--import",
    pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,
    entry,
  ];
}

/** Resolve the Compose interpolation forms the pinned baseline and the SMTP
 * renderer use. An unknown variable is an error, never an empty string.
 */
export function interpolate(
  value: string,
  variables: Record<string, string>,
): string {
  return value.replace(
    /\$\{([A-Z_][A-Z0-9_]*)(?::([-+])([^}]*))?\}/g,
    (_match, name: string, operator?: string, operand?: string) => {
      const found = variables[name];
      if (operator === "+") return found ? (operand ?? "") : "";
      if (operator === "-") return found ? found : (operand ?? "");
      if (found === undefined)
        throw new Error(`Compose variable ${name} is not defined`);
      return found;
    },
  );
}

/** The exact environment Auth, PostgREST and Storage receive from the Compose
 * renderer, with every reference resolved. Native settings start from this so
 * both runtimes hand the services one contract.
 */
export function composeContract(
  env: StackEnv,
  toml: string,
  secrets: StackSecrets,
  smtp: Record<string, string>,
): Record<"auth" | "rest" | "storage", Record<string, string>> {
  const services = renderCompose(env, toml).services;
  const variables = { ...composeEnvironment(env, secrets), ...smtp };
  const resolve = (name: string) =>
    Object.fromEntries(
      Object.entries(services[name]?.environment ?? {}).map(([key, value]) => [
        key,
        interpolate(String(value), variables),
      ]),
    );
  return {
    auth: resolve("auth"),
    rest: resolve("rest"),
    storage: resolve("storage"),
  };
}

export function serviceDatabaseUrl(
  role: string,
  logins: DbLogins,
  port: number,
): string {
  const password = logins[role];
  if (!password) throw new Error(`No stored login for database role ${role}`);
  return `postgres://${role}:${encodeURIComponent(password)}@127.0.0.1:${port}/postgres`;
}

const INHERITED = [
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "USERNAME",
  "USERPROFILE",
  "HOME",
  "LANG",
];

/** Services get a small, explicit environment: nothing from the operator's
 * shell (which may hold unrelated keys) and temp files inside the stack.
 */
export function baseEnvironment(
  layout: NativeLayout,
  parent: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of INHERITED) {
    const value = parent[name];
    if (value !== undefined) env[name] = value;
  }
  return {
    ...env,
    PATH: parent.PATH ?? parent.Path ?? "",
    TEMP: layout.tmp,
    TMP: layout.tmp,
    TMPDIR: layout.tmp,
    APPDATA: join(layout.tmp, "appdata"),
    LOCALAPPDATA: join(layout.tmp, "localappdata"),
  };
}

/** Operator settings the supervisor itself reads (never passed on to the
 * services): the root, cache, rehearsal ports, CI root, e2e ports and the
 * data volume reserve its start check and watcher enforce.
 */
const SUPERVISOR_SETTINGS = [
  "MELLODIFAI_ROOT",
  "MELLODIFAI_NATIVE_CACHE",
  "MELLODIFAI_DESKTOP_DATA",
  "MDF_NATIVE_REHEARSAL_PORT_BASE",
  "MDF_NATIVE_DATA_RESERVE_BYTES",
  "RUNNER_TEMP",
  "CI",
  "E2E_PORT",
  "E2E_EDGE_PORT",
];

/** The environment of the detached supervisor process. */
export function supervisorEnvironment(
  layout: NativeLayout,
  parent: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env = baseEnvironment(layout, parent);
  for (const name of SUPERVISOR_SETTINGS) {
    const value = parent[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** Origins of the web app of a stack: the only pages CORS answers. */
export function appOrigins(env: StackEnv): string[] {
  const origins = [ENV_TABLE[env].siteUrl, ...redirectUrls(env)].map(
    (url) => new URL(url.replace(/\/\*\*$/, "")).origin,
  );
  return [...new Set(origins)];
}

export function gatewayConfig(
  env: StackEnv,
  layout: NativeLayout,
  secrets: StackSecrets,
  hopSecret: string,
): GatewayConfig {
  return {
    host: "127.0.0.1",
    port: layout.ports.api,
    upstreams: {
      auth: loopback(layout.ports.auth),
      rest: loopback(layout.ports.rest),
      storage: loopback(layout.ports.storage),
    },
    keys: { anon: secrets.anon, service: secrets.service },
    hopSecret,
    appOrigins: appOrigins(env),
  };
}

export const GATEWAY_CONFIG_FILE = "gateway.json";

/** Pure description of every long-running service process. Secrets appear
 * only in environment values, never in a command line.
 */
export function nativePlan(input: PlanInput): ProcessSpec[] {
  const { env, layout, tools, logins } = input;
  const { ports } = layout;
  const contract = composeContract(env, input.toml, input.secrets, input.smtp);
  const base = baseEnvironment(layout);
  const catcher = ports.mailHttp !== null && ports.mailSmtp !== null;
  // Readiness probes go straight to the service, so they prove the hop too.
  const hop = { [HOP_HEADER]: input.hopSecret };

  const auth: Record<string, string> = {
    ...contract.auth,
    GOTRUE_API_HOST: "127.0.0.1",
    GOTRUE_API_PORT: String(ports.auth),
    MDF_HOP_SECRET: input.hopSecret,
    // Auth's request lines carry full redirect and referrer URLs, query
    // strings included (finding S1). The gateway logs every request without
    // them; Auth logs warnings and errors only.
    GOTRUE_LOG_LEVEL: "warn",
    // Auth defaults to zero idle connections. PostgreSQL starts a process for
    // each connection on Windows, so keep a bounded pool available for reuse.
    GOTRUE_DB_MAX_POOL_SIZE: contract.auth.GOTRUE_DB_MAX_POOL_SIZE ?? "10",
    GOTRUE_DB_MAX_IDLE_POOL_SIZE:
      contract.auth.GOTRUE_DB_MAX_IDLE_POOL_SIZE ?? "5",
    GOTRUE_DB_DATABASE_URL: serviceDatabaseUrl(
      "supabase_auth_admin",
      logins,
      ports.db,
    ),
    ...(catcher
      ? {
          GOTRUE_SMTP_HOST: "127.0.0.1",
          GOTRUE_SMTP_PORT: String(ports.mailSmtp),
        }
      : {}),
  };
  for (const [key, value] of Object.entries(auth))
    if (key.startsWith("GOTRUE_MAILER_TEMPLATES_"))
      auth[key] = value.replace(
        /^http:\/\/templates:8080\//,
        `${loopback(ports.templates)}/`,
      );

  const specs: ProcessSpec[] = [
    {
      id: "auth",
      command: tools.auth,
      args: ["serve"],
      env: { ...base, ...auth },
      cwd: dirname(tools.auth),
      dependsOn: ["database", "templates", ...(catcher ? ["mailpit"] : [])],
      ready: `${loopback(ports.auth)}/admin/users?page=1&per_page=1`,
      readyHeaders: {
        Authorization: `Bearer ${input.secrets.service}`,
        ...hop,
      },
    },
    {
      id: "rest",
      command: tools.postgrest,
      args: [],
      env: {
        ...base,
        // PostgREST loads libpq from the PostgreSQL binaries.
        PATH: `${tools.pgBin}${delimiter}${base.PATH}`,
        ...contract.rest,
        // EDB's Windows libintl can abort (exit 3) when libpq's startup
        // threads initialize translated messages concurrently. The C locale
        // bypasses catalog initialization; this does not change DB collation.
        LANG: "C",
        LC_ALL: "C",
        LC_MESSAGES: "C",
        LANGUAGE: "C",
        PGRST_DB_URI: serviceDatabaseUrl("authenticator", logins, ports.db),
        PGRST_SERVER_HOST: "127.0.0.1",
        PGRST_SERVER_PORT: String(ports.rest),
        // PostgREST cannot check the gateway's hop secret: direct loopback
        // access is an accepted exposure (anon key public, JWT and RLS
        // decide). Its own CORS answers the app's origins only, never "*".
        PGRST_SERVER_CORS_ALLOWED_ORIGINS: appOrigins(env).join(","),
      },
      cwd: dirname(tools.postgrest),
      dependsOn: ["database"],
      ready: `${loopback(ports.rest)}/`,
    },
    {
      id: "storage",
      command: tools.node,
      args: ["dist/start/server.js"],
      env: {
        ...base,
        ...contract.storage,
        NODE_ENV: "production",
        DATABASE_URL: serviceDatabaseUrl(
          "supabase_storage_admin",
          logins,
          ports.db,
        ),
        POSTGREST_URL: loopback(ports.rest),
        FILE_STORAGE_BACKEND_PATH: layout.objects,
        SERVER_HOST: "127.0.0.1",
        SERVER_PORT: String(ports.storage),
        MDF_HOP_SECRET: input.hopSecret,
      },
      cwd: tools.storageDir,
      dependsOn: ["database", "rest"],
      ready: `${loopback(ports.storage)}/bucket`,
      readyHeaders: {
        Authorization: `Bearer ${input.secrets.service}`,
        ...hop,
      },
    },
  ];
  if (catcher)
    specs.push({
      id: "mailpit",
      command: tools.mailpit,
      args: [],
      env: {
        ...base,
        MP_UI_BIND_ADDR: `127.0.0.1:${ports.mailHttp}`,
        MP_SMTP_BIND_ADDR: `127.0.0.1:${ports.mailSmtp}`,
        MP_DISABLE_VERSION_CHECK: "true",
      },
      cwd: dirname(tools.mailpit),
      dependsOn: [],
      ready: `${loopback(ports.mailHttp as number)}/readyz`,
    });
  specs.push({
    id: "gateway",
    command: input.tsx.node,
    args: gatewayArgs(input.opsDir),
    env: {
      ...base,
      MDF_GATEWAY_CONFIG: join(layout.config, GATEWAY_CONFIG_FILE),
    },
    cwd: input.opsDir,
    dependsOn: ["auth", "rest", "storage"],
    ready: `${loopback(ports.api)}/health`,
    ipc: true,
  });
  return specs;
}

/** Environment for the one-shot migration commands of Auth and Storage. */
export function migrationEnvironments(specs: ProcessSpec[]) {
  const find = (id: string) => {
    const spec = specs.find((item) => item.id === id);
    if (!spec) throw new Error(`Missing native service: ${id}`);
    return spec;
  };
  return { auth: find("auth"), storage: find("storage") };
}
