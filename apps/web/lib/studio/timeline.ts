import { parseLyricTiming, timelineHistory } from "@mellodifai/shared";
import { z } from "zod";
import { callOps } from "@/lib/db/ops-client";
import { sessionCtx } from "@/lib/ops/context";

const draft = z.object({
  source: z.uuid().nullable(),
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
  return { ...data, timing: parseLyricTiming(data.timing) };
}
