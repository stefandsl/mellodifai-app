import { createHash, randomUUID } from "node:crypto";
import type { OpsResult, SongEngine } from "@mellodifai/shared";
import {
  defaultVisualizerParams,
  desktopFeatureReason,
  desktopRequirements,
  resolveSongVideo,
  videoEditInputs,
} from "@mellodifai/shared";
import { revalidatePath } from "next/cache";
import { callOps } from "@/lib/db/ops-client";
import {
  isDesktopApp,
  keyNoticeAudience,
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

async function latestWorkerAndRole(userId?: string): Promise<{
  engines: unknown;
  isAdmin: boolean;
}> {
  try {
    if (typeof createClient !== "function")
      return { engines: undefined, isAdmin: isDesktopApp() };
    const supabase = await createClient();
    const [workerRes, profileRes] = await Promise.all([
      supabase
        .from("workers")
        .select("engines")
        .order("last_seen", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle(),
      userId
        ? supabase
            .from("profiles")
            .select("role")
            .eq("id", userId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    return {
      engines: workerRes.data?.engines,
      isAdmin: profileRes.data?.role === "admin",
    };
  } catch {
    return { engines: undefined, isAdmin: isDesktopApp() };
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
    if (isDesktopApp() && process.env.MDF_CUSTOM_ENGINE !== "1") {
      const value = parsed.data as {
        video?: string;
        settings?: { video?: string };
      };
      const feature =
        (
          {
            stems_request: "stems",
            lyric_alignment_request: "align_lyrics",
            remake_start: "remake_ingest",
            remake_retry: "remake_ingest",
            video_make: "timing",
            ...Object.fromEntries(
              Object.keys(videoEditInputs).map((name) => [name, "video_edit"]),
            ),
            video_rerender: "render_master",
          } as Record<string, string>
        )[def.name] ??
        ((SONG_CREATE_OPS.has(def.name) || def.name === "song_video_set") &&
        resolveSongVideo(value?.settings?.video ?? value?.video) === "lyric"
          ? "timing"
          : "");
      const reason = desktopFeatureReason(feature, "en");
      if (reason) {
        console.warn(
          "Desktop stage unavailable:",
          feature,
          desktopRequirements[feature],
        );
        return {
          ok: false,
          code: "validation",
          message: reason,
          details: { reason: "desktop_feature", stage: feature },
        };
      }
    }
    const textOp = ["lyrics_assist_request", "remake_start"].includes(def.name);
    if (SONG_CREATE_OPS.has(def.name) || textOp) {
      const engine = requestedEngine(parsed.data);
      const desktop = isDesktopApp();
      const sessionInfo =
        ctx.actor_kind === "session"
          ? await latestWorkerAndRole(ctx.user_id)
          : { engines: undefined, isAdmin: true };
      const keys = resolveProviderKeys(sessionInfo.engines);
      const missing = textOp
        ? keys?.openrouter === false
          ? ["openrouter" as const]
          : []
        : missingKeysForEngine(engine, keys);
      if (missing.length > 0) {
        const audience = keyNoticeAudience({
          desktop,
          isAdmin: sessionInfo.isAdmin,
        });
        return {
          ok: false,
          code: "validation",
          message: missingKeysMessage("en", missing, engine, audience),
          details: { reason: "missing_keys", missing, engine, audience },
        };
      }
    }
    const requestCtx = {
      ...ctx,
      ...(def.name === "take_pick" &&
      isDesktopApp() &&
      process.env.MDF_CUSTOM_ENGINE !== "1"
        ? { desktop_take_defaults: defaultVisualizerParams() }
        : {}),
      ...(def.name === "lyrics_approve" &&
      isDesktopApp() &&
      process.env.MDF_CUSTOM_ENGINE !== "1"
        ? { desktop_lyrics_approval: true }
        : {}),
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
    if (result.message === "invalid desktop lyric video")
      return {
        ...result,
        message: desktopFeatureReason("timing", "en")!,
        ...(key ? { idempotency_key: key } : {}),
      };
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
