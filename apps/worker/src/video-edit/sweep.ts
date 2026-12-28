import { lstat, readdir, realpath, rm } from "node:fs/promises";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { LANGS } from "@mellodifai/shared";
import type { SupabaseClient } from "@supabase/supabase-js";

import { processIdentities } from "../../../../ops/lib/native/host.js";
import { confirmedDead } from "../../../../ops/lib/worker-id.js";

export async function recoverEditAttempts(client: SupabaseClient) {
  const recovered = new Set<string>();
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const { data } = await client
      .from("jobs")
      .select("id,worker_id,edit_pid,edit_process_start,edit_attempt")
      .eq("stage", "video_edit")
      .eq("status", "running")
      .eq("edit_host", hostname())
      .gt("id", after)
      .order("id")
      .limit(100)
      .throwOnError();
    if (!data?.length) return recovered;
    for (const job of data) {
      after = job.id;
      if (
        !job.edit_attempt ||
        !job.worker_id ||
        !Number.isSafeInteger(job.edit_pid) ||
        job.edit_pid <= 0
      )
        continue;
      if (!confirmedDead(job.edit_pid)) {
        if (!job.edit_process_start) continue;
        const live = await processIdentities([job.edit_pid]).catch(() => null);
        const start = live?.get(job.edit_pid)?.startedAt;
        if (!start || start === job.edit_process_start) continue;
      }
      const { data: rows } = await client
        .from("jobs")
        .update({
          status: "queued",
          worker_id: null,
          heartbeat_at: null,
          started_at: null,
        })
        .eq("id", job.id)
        .eq("status", "running")
        .eq("worker_id", job.worker_id)
        .eq("edit_attempt", job.edit_attempt)
        .select("id")
        .throwOnError();
      if (rows?.length)
        recovered.add("video-edit-" + job.edit_attempt.replaceAll("-", ""));
    }
  }
}

export async function sweepEditWorkspaces(
  projects: string,
  protectedWorkspace: (
    project: string,
    lang: string,
    dir: string,
    knownDead?: boolean,
  ) => Promise<boolean>,
  recovered: ReadonlySet<string> = new Set(),
) {
  async function directories(parent: string) {
    return (await readdir(parent, { withFileTypes: true })).filter((entry) =>
      entry.isDirectory(),
    );
  }
  const base = await realpath(projects).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (!base) return;
  for (const project of await directories(base)) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(project.name))
      continue;
    const projectDir = join(base, project.name);
    for (const lang of await directories(projectDir)) {
      if (!LANGS.some((code) => code === lang.name)) continue;
      const song = join(projectDir, lang.name);
      for (const entry of await directories(song)) {
        if (!/^video-edit-(?:[a-zA-Z0-9]{6}|[a-f0-9]{32})$/u.test(entry.name))
          continue;
        const dir = join(song, entry.name);
        const dead = recovered.has(entry.name);
        if (
          !dead &&
          Date.now() - (await lstat(dir)).mtimeMs < 24 * 60 * 60 * 1000
        )
          continue;
        if (await protectedWorkspace(project.name, lang.name, dir, dead))
          continue;
        if ((await realpath(dir)) === dir)
          await rm(dir, { recursive: true, force: true });
      }
    }
  }
}

export function editWorkspaceProtection(client: SupabaseClient) {
  return async (
    project: string,
    lang: string,
    dir: string,
    knownDead = false,
  ) => {
    const { data: versions } = await client
      .from("versions")
      .select("id")
      .eq("project_id", project)
      .eq("lang", lang)
      .throwOnError();
    const ids = (versions ?? []).map((v) => v.id);
    if (!ids.length) return false;
    if (!knownDead) {
      const { data: running } = await client
        .from("jobs")
        .select("id")
        .in("version_id", ids)
        .eq("stage", "video_edit")
        .eq("status", "running")
        .limit(1)
        .throwOnError();
      if (running?.length) return true;
    }
    for (const name of ["main.mp4", "short.mp4", "edit.xml", "edit.fcpxml"]) {
      const { data: renders } = await client
        .from("renders")
        .select("id")
        .in("version_id", ids)
        .eq("kind", "edit")
        .eq("path", resolve(dir, name))
        .limit(1)
        .throwOnError();
      if (renders?.length) return true;
    }
    return false;
  };
}
