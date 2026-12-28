"use server";

import { EditResult, JobStatus } from "@mellodifai/shared";
import { headers } from "next/headers";
import { z } from "zod";
import { editErrorCode } from "@/lib/edit-error";
import { sessionCtx } from "@/lib/ops/context";
import { jobCancel } from "@/lib/ops/defs/job-cancel";
import { jobStatus } from "@/lib/ops/defs/job-status";
import { tokenOps } from "@/lib/ops/registry";
import { runOp } from "@/lib/ops/run";
import { isRemote } from "@/lib/remote";
import { runAction } from "@/lib/run-action";
import { createClient } from "@/lib/supabase/server";

const operations = z.enum([
  "video_short",
  "video_export_interchange",
  "video_captions",
]);
export async function requestVideoEdit(
  operation: z.infer<typeof operations>,
  input: unknown,
) {
  return runAction(tokenOps[operations.parse(operation)], input);
}

export async function cancelVideoEdit(jobId: string) {
  return runAction(jobCancel, { job_id: jobId });
}

export async function listVideoEdits(versionId: string, page = 0) {
  if (isRemote(await headers())) return;
  const ctx = await sessionCtx();
  if (!ctx.user_id || !z.uuid().safeParse(versionId).success)
    throw new Error("Unavailable");
  const pageSize = 10;
  const start = z.int().nonnegative().parse(page) * pageSize;
  const db = await createClient();
  const { data } = await db
    .from("jobs")
    .select("id,status,operation:payload->>operation")
    .eq("owner_id", ctx.user_id)
    .eq("version_id", versionId)
    .eq("stage", "video_edit")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(start, start + pageSize)
    .throwOnError();
  const rows = data ?? [];
  return {
    jobs: rows.slice(0, pageSize).map((row) => ({
      ...row,
      status: JobStatus.shape.status.parse(row.status),
    })),
    more: rows.length > pageSize,
  };
}

export async function readVideoEdit(jobId: string) {
  if (isRemote(await headers())) return;
  const ctx = await sessionCtx();
  const input = { job_id: jobId };
  const result = await runOp(jobStatus, ctx, input);
  if (
    !result.ok ||
    "committed" in result ||
    result.data.job.stage !== "video_edit"
  )
    throw new Error("Unavailable");
  const { status, progress, error } = result.data.job;
  if (status !== "done") {
    const reason = error?.includes("source video is missing")
      ? "missingSource"
      : error?.includes("needs timed lyrics")
        ? "needTiming"
        : error?.includes("range within")
          ? "invalidRange"
          : null;
    return {
      status,
      progress,
      reason: editErrorCode(error) ?? reason,
      files: null,
    } as const;
  }
  const output = await runOp(tokenOps.edit_get, ctx, input);
  if (!output.ok || "committed" in output) throw new Error("Unavailable");
  const { edit } = z.object({ edit: EditResult }).parse(output.data);
  return { status, progress, files: edit };
}
