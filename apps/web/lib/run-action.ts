import {
  desktopFeatureReason,
  type OpsErrorCode,
  type SongEngine,
  t,
} from "@mellodifai/shared";
import { headers } from "next/headers";
import type { ZodType } from "zod";
import type { ActionResult } from "./action-result";
import { editErrorCode } from "./edit-error";
import { getLocale } from "./locale";
import { sessionCtx } from "./ops/context";
import { runOp } from "./ops/run";
import type { OpDef } from "./ops/types";
import {
  type KeyNoticeAudience,
  missingKeysMessage,
  type ProviderKey,
} from "./provider-keys";
import { isRemote } from "./remote";
import { st } from "./studio/i18n";

function missingKeysDetails(details: unknown): {
  missing: ProviderKey[];
  engine: SongEngine;
  audience: KeyNoticeAudience;
} | null {
  if (!details || typeof details !== "object") return null;
  const record = details as {
    reason?: unknown;
    missing?: unknown;
    engine?: unknown;
    audience?: unknown;
  };
  if (record.reason !== "missing_keys" || !Array.isArray(record.missing))
    return null;
  const missing = record.missing.filter(
    (k): k is ProviderKey => k === "openrouter" || k === "kie",
  );
  if (missing.length === 0) return null;
  const engine: SongEngine =
    record.engine === "ace-step" || record.engine === "yue2"
      ? record.engine
      : "kie";
  const audience: KeyNoticeAudience =
    record.audience === "server-admin" || record.audience === "member"
      ? record.audience
      : "desktop-admin";
  return { missing, engine, audience };
}

export function runAction<I, O>(
  def: OpDef<I, O>,
  input: unknown,
  options?: { idempotencyKey?: string; count?: number },
): Promise<ActionResult>;
export async function runAction<I, O>(
  def: OpDef<I, O>,
  input: unknown,
  options?: { idempotencyKey?: string; count?: number },
): Promise<ActionResult> {
  try {
    if (isRemote(await headers())) return opsFailure("forbidden_scope");
  } catch {
    return opsFailure("internal");
  }
  return remoteAction(def, input, options);
}

async function opsFailure(code: OpsErrorCode): Promise<ActionResult> {
  return { ok: false, code, error: t(await getLocale(), `error.${code}`) };
}

type UnauthenticatedAction<I> = {
  unauthenticated: true;
  input: ZodType<I>;
  rateLimit: (input: I) => boolean;
  run: (input: I) => Promise<ActionResult>;
};

export async function remoteAction<I, O>(
  def: OpDef<I, O> | UnauthenticatedAction<I>,
  input: unknown,
  options?: { idempotencyKey?: string; count?: number },
): Promise<ActionResult> {
  if ("unauthenticated" in def) {
    const parsed = def.input.safeParse(input);
    if (!parsed.success) return opsFailure("validation");
    if (!def.rateLimit(parsed.data)) return opsFailure("rate_limited");
    // These public sign-in handlers own their errors and may redirect after verification.
    return def.run(parsed.data);
  }
  try {
    const ctx = await sessionCtx();
    const result = await runOp(
      def,
      { ...ctx, idempotency_key: options?.idempotencyKey },
      input,
    );
    if (!result.ok) {
      const edit = editErrorCode(result.message);
      if (edit)
        return {
          ok: false,
          code: result.code,
          error: st(await getLocale(), `vedit.${edit}`),
        };
      const feature = result.details as
        | { reason?: string; stage?: string }
        | undefined;
      if (feature?.reason === "desktop_feature" && feature.stage)
        return {
          ok: false,
          code: result.code,
          error:
            desktopFeatureReason(feature.stage, await getLocale()) ??
            result.message,
        };
      const missingKeys = missingKeysDetails(result.details);
      if (missingKeys) {
        return {
          ok: false,
          code: result.code,
          error: missingKeysMessage(
            await getLocale(),
            missingKeys.missing,
            missingKeys.engine,
            missingKeys.audience,
          ),
        };
      }
      return {
        ...(await opsFailure(result.code)),
        ...(result.idempotency_key
          ? { idempotencyKey: result.idempotency_key }
          : {}),
      };
    }
    if ("committed" in result) return { ok: true, committed: true };
    const data = result.data;
    const id =
      data && typeof data === "object"
        ? "project_id" in data
          ? data.project_id
          : "playlist_id" in data
            ? data.playlist_id
            : "id" in data
              ? data.id
              : "edit_id" in data
                ? data.edit_id
                : "take_id" in data
                  ? data.take_id
                  : "job_id" in data
                    ? data.job_id
                    : "jobs" in data && Array.isArray(data.jobs)
                      ? data.jobs[0]?.job_id
                      : undefined
        : undefined;
    const count =
      data && typeof data === "object" && "count" in data
        ? data.count
        : options?.count;
    return {
      ok: true,
      ...(typeof id === "string" ? { id } : {}),
      ...(typeof count === "number" ? { count } : {}),
    };
  } catch {
    return opsFailure("unauthorized");
  }
}
