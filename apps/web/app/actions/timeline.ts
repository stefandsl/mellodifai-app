"use server";
import {
  changeTimeline,
  timelineOp,
  videoEditInputs,
} from "@mellodifai/shared";
import { headers } from "next/headers";
import { z } from "zod";
import { define, JobsResult } from "@/lib/ops/defs/base";
import { isRemote } from "@/lib/remote";
import { runAction } from "@/lib/run-action";
import { timelineDraft } from "@/lib/studio/timeline";

const command = z.union([z.literal("undo"), z.literal("redo"), timelineOp]);
export async function updateTimeline(
  version: string,
  source: string,
  revision: number,
  fingerprint: string,
  operation: z.infer<typeof command>,
) {
  if (isRemote(await headers())) return;
  const draft = await timelineDraft(version);
  if (
    !draft.duration ||
    fingerprint !== draft.fingerprint ||
    source !== draft.source ||
    revision !== draft.revision
  )
    throw Error("Draft changed");
  const next = changeTimeline(
    draft.history ?? {
      duration: draft.duration,
      fingerprint: draft.fingerprint,
      operations: [],
      cursor: 0,
    },
    command.parse(operation),
  );
  return timelineDraft(version, revision, source, next);
}

const exportOp = define(
  "video_timeline",
  videoEditInputs.video_timeline,
  ({ version_id, ...params }) => [version_id, params],
  JobsResult,
);
export async function exportTimeline(version: string, revision: number) {
  if (isRemote(await headers())) return;
  const draft = await timelineDraft(version);
  if (!draft.history || !draft.source || draft.revision !== revision)
    throw Error("Draft changed");
  return runAction(exportOp, {
    version_id: version,
    source_render_id: draft.source,
    history: draft.history,
  });
}
