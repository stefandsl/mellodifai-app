import { lstat, readdir, realpath, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { LANGS } from "@mellodifai/shared";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function sweepEditWorkspaces(
  projects: string,
  protectedWorkspace: (
    project: string,
    lang: string,
    dir: string,
  ) => Promise<boolean>,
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
        if (!/^video-edit-[a-zA-Z0-9]{6}$/u.test(entry.name)) continue;
        const dir = join(song, entry.name);
        if (Date.now() - (await lstat(dir)).mtimeMs < 24 * 60 * 60 * 1000)
          continue;
        if (await protectedWorkspace(project.name, lang.name, dir)) continue;
        if ((await realpath(dir)) === dir)
          await rm(dir, { recursive: true, force: true });
      }
    }
  }
}

export function editWorkspaceProtection(client: SupabaseClient) {
  return async (project: string, lang: string, dir: string) => {
    const { data: versions } = await client
      .from("versions")
      .select("id")
      .eq("project_id", project)
      .eq("lang", lang)
      .throwOnError();
    const ids = (versions ?? []).map((v) => v.id);
    if (!ids.length) return false;
    const { data: running } = await client
      .from("jobs")
      .select("id")
      .in("version_id", ids)
      .eq("stage", "video_edit")
      .eq("status", "running")
      .limit(1)
      .throwOnError();
    if (running?.length) return true;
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
