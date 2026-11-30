import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Db, Take } from "./db.js";
import type { Engine } from "./engine.js";
import { workerTempDir } from "./runtime.js";
import { decodedFrames } from "./stages/audio-util.js";
import { takeAudio } from "./stages/take-audio.js";
import type { Storage } from "./storage.js";
import type { WorkspaceFactory } from "./workspace.js";

// Older and browser-edited takes lack a measured duration. Use the same source
// selection and PCM clock as regeneration, without enqueuing a billable job.
export async function measureMissingTakes(opts: {
  client: SupabaseClient;
  db: Pick<Db, "getVersion">;
  engine: Engine;
  storage: Storage;
  workspace: WorkspaceFactory;
  signal: AbortSignal;
  owner?: string;
  report: (line: string) => void;
}) {
  let cursor: string | undefined;
  while (!opts.signal.aborted) {
    let query = opts.client
      .from("takes")
      .select(
        "id,version_id,engine,generation,take_number,source,audio_preview_path",
      )
      .is("duration_samples", null)
      .not("audio_preview_path", "is", null)
      .order("id")
      .limit(20);
    if (opts.owner) query = query.eq("owner_id", opts.owner);
    if (cursor) query = query.gt("id", cursor);
    const { data } = await query.throwOnError();
    if (!data?.length) break;
    for (const take of data as Take[]) {
      if (opts.signal.aborted) return;
      cursor = take.id;
      const dir = await mkdtemp(join(workerTempDir(), "take-duration-"));
      try {
        const version = await opts.db.getVersion(take.version_id);
        if (!version || !take.audio_preview_path) continue;
        const ws = await opts.workspace.forVersion(
          version.project_id,
          version.lang,
        );
        const file = await takeAudio(
          { ws, version, storage: opts.storage },
          take,
          dir,
        );
        const frames = await decodedFrames(
          { ws, engine: opts.engine, signal: opts.signal },
          file,
        );
        if (frames)
          await opts.client
            .from("takes")
            .update({ duration_samples: frames })
            .eq("id", take.id)
            .eq("audio_preview_path", take.audio_preview_path)
            .is("duration_samples", null)
            .throwOnError();
      } catch (error) {
        if (!opts.signal.aborted)
          opts.report(`Could not measure take ${take.id}: ${String(error)}`);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }
}
