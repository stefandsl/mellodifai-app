import { createHash, randomUUID } from "node:crypto";
import type { OpsResult, SongEngine } from "@mellodifai/shared";
import { revalidatePath } from "next/cache";
import { callOps } from "@/lib/db/ops-client";
import {
  missingKeysForEngine,
  missingKeysMessage,
  resolveProviderKeys,
} from "@/lib/provider-keys";
import {
  PUBLISHING_OFF_MESSAGE,
  PUBLISHING_OPS,
  publishingOff,
} from "@/lib/publishing-off";
import { createClient } from "@/lib/supabase/server";
import type { OpDef, OpRunResult, OpsCtx } from "./types";

const SONG_CREATE_OPS: ReadonlySet<string> = new Set([
  "song_create",
  "admin_project_create",
]);

async function latestWorkerEngines(): Promise<unknown> {
  try {
    if (typeof createClient !== "function") return undefined;
    const supabase = await createClient();
    const { data } = await supabase
      .from("workers")
      .select("engines")
      .order("last_seen", { ascending: false })
      .limit(1)
      .maybeSingle();
    return data?.engines;
  } catch {
    return undefined;
  }
}

function requestedEngine(input: unknown): SongEngine {
  if (
    input &&
    typeof input === "object" &&
    "settings" in input &&
    input.settings &&
    typeof input.settings === "object" &&
    "engine" in input.settings
  ) {
    const engine = (input.settings as { engine?: unknown }).engine;
    if (engine === "kie" || engine === "ace-step" || engine === "yue2")
      return engine;
  }
  return "kie";
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}

export function requestHash(op: string, input: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical({ op, input })))
    .digest("hex");
}

export async function runOp<I, O>(
  def: OpDef<I, O>,
  ctx: OpsCtx,
  input: unknown,
): Promise<OpRunResult<O>> {
  let result: OpsResult<O>;
  let key: string | undefined;
  let dispatched = false;
  const uncertain = (): OpRunResult<O> => ({
    ok: false,
    code:
      def.mutating && (def.scope === "spend" || def.reservesPaidWork)
        ? "ambiguous_spend"
        : "internal",
    message:
      "Completion unknown. Do not automatically retry. Retain the original idempotency key.",
    ...(key ? { idempotency_key: key } : {}),
  });
  if (publishingOff() && PUBLISHING_OPS.has(def.name))
    return {
      ok: false,
      code: "forbidden_scope",
      message: PUBLISHING_OFF_MESSAGE,
    };
  try {
    const parsed = def.input.safeParse(input);
    if (!parsed.success)
      return { ok: false, code: "validation", message: "Invalid input" };
    if (SONG_CREATE_OPS.has(def.name)) {
      const engine = requestedEngine(parsed.data);
      const workerEngines =
        ctx.actor_kind === "session" ? await latestWorkerEngines() : undefined;
      const keys = resolveProviderKeys(workerEngines);
      const missing = missingKeysForEngine(engine, keys);
      if (missing.length > 0) {
        return {
          ok: false,
          code: "validation",
          message: missingKeysMessage("en", missing, engine),
          details: { reason: "missing_keys", missing, engine },
        };
      }
    }
    const requestCtx = {
      ...ctx,
      request_hash: requestHash(def.name, parsed.data),
    };
    const args = def.args(parsed.data);
    if (def.key) {
      key =
        ctx.idempotency_key ??
        (ctx.actor_kind === "session" ? randomUUID() : undefined);
      if (!key || key.length < 8 || key.length > 100)
        return {
          ok: false,
          code: "validation",
          message: "Invalid idempotency key",
        };
      requestCtx.idempotency_key = key;
      // callOps uses an autocommit statement; opening completes before the mutation starts.
      const begin = await callOps<
        { status: "new" } | { status: "replay"; response: OpsResult<O> }
      >("idem_begin", [requestCtx, key, requestCtx.request_hash]);
      if (!begin.ok) return { ...begin, idempotency_key: key };
      if (begin.data?.status === "replay") {
        result = begin.data.response;
        if (!result || typeof result.ok !== "boolean")
          return {
            ok: false,
            code: "internal",
            message: "Invalid idempotency response",
          };
      } else if (begin.data?.status === "new") {
        dispatched = true;
        result = await callOps<O>(def.fn, [requestCtx, ...args]);
      } else {
        return {
          ok: false,
          code: "internal",
          message: "Invalid idempotency response",
        };
      }
    } else {
      dispatched = true;
      result = await callOps<O>(def.fn, [requestCtx, ...args]);
    }
  } catch {
    if (dispatched) return uncertain();
    return { ok: false, code: "internal", message: "Internal error" };
  }
  if (!result.ok) {
    if (
      dispatched &&
      result.details &&
      typeof result.details === "object" &&
      "reason" in result.details &&
      result.details.reason === "completion_unknown"
    )
      return uncertain();
    return { ...result, ...(key ? { idempotency_key: key } : {}) };
  }
  let data: O;
  try {
    data = def.output.parse(result.data);
  } catch {
    console.error("Operation output contract validation failed:", def.name);
    if (def.mutating) return { ok: true, committed: true };
    return {
      ok: false,
      code: "internal",
      message: "Invalid operation response",
    };
  }
  if (def.mutating) {
    try {
      for (const path of def.revalidate(data)) revalidatePath(path);
      for (const path of ["/library", "/create", "/playlists", "/search"])
        revalidatePath(path);
      for (const path of [
        "/projects/[id]",
        "/playlists/[id]",
        "/stems/[id]",
        "/editor/[id]",
      ])
        revalidatePath(path, "page");
    } catch {
      // The mutation committed. Reporting failure could cause a duplicate paid job.
      console.error("Operation committed, but path revalidation failed");
    }
  }
  return { ok: true, data };
}
