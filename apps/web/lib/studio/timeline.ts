import { join } from "node:path";
import { parseLyricTiming, timelineHistory } from "@mellodifai/shared";
import { previewMetadata } from "@mellodifai/shared/edit-download";
import { z } from "zod";
import { callOps } from "@/lib/db/ops-client";
import { sessionCtx } from "@/lib/ops/context";

const draft = z.object({
  source: z.uuid().nullable(),
  bound_source: z.uuid().nullable(),
  path: z.string().nullable(),
  project: z.uuid(),
  lang: z.string(),
  job: z.uuid().nullable(),
  revision: z.int(),
  history: timelineHistory.nullable(),
  timing: z.unknown(),
});
export async function timelineDraft(
  version: string,
  revision: number | null = null,
  source: string | null = null,
  history: unknown = null,
) {
  const ctx = await sessionCtx();
  if (ctx.remote) throw Error("Unavailable");
  const result = await callOps("timeline_draft", [
    ctx,
    z.uuid().parse(version),
    revision,
    source,
    history,
  ]);
  if (!result.ok) throw Error("Unavailable");
  const data = draft.parse(result.data);
  const root =
    process.env.RUNNER_TEMP ?? process.env.MELLODIFAI_ROOT ?? "E:/mellodifai";
  const meta = data.path
    ? await previewMetadata(
        root,
        join(root, "projects", data.project, data.lang),
        data.path,
      ).catch(() => null)
    : null;
  const changed =
    !!data.history &&
    (data.source !== data.bound_source ||
      data.history.fingerprint !== meta?.fingerprint ||
      data.history.duration !== meta?.duration);
  return {
    source: data.source,
    job: data.job,
    revision: data.revision,
    changed,
    duration: meta?.duration ?? 0,
    fingerprint: meta?.fingerprint ?? "",
    history: changed ? null : data.history,
    timing: parseLyricTiming(data.timing),
  };
}
