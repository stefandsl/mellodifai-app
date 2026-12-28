import { rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  isHistoryOperation,
  type VideoEdit,
  videoEditInputs,
} from "@mellodifai/shared";
import { z } from "zod";
import type { StageHandler } from "../loop.js";
import { editVideo } from "../video-edit/engine.js";
import { makeRenderPreview } from "./render.js";

const payload = z.object({
  operation: z.enum(
    Object.keys(videoEditInputs) as [
      keyof typeof videoEditInputs,
      ...(keyof typeof videoEditInputs)[],
    ],
  ),
  params: z.record(z.string(), z.unknown()),
  render_id: z.uuid(),
  edit_render_id: z.uuid(),
  take_id: z.uuid().optional(),
});

export const videoEdit: StageHandler = async (ctx) => {
  const parsed = payload.safeParse(ctx.job.payload);
  if (!parsed.success) throw new Error("Invalid video edit request.");
  const { operation, params, render_id, edit_render_id, take_id } = parsed.data;
  const options = videoEditInputs[operation].safeParse({
    ...params,
    ...(isHistoryOperation(operation) ? { source_render_id: render_id } : {}),
    version_id: ctx.version.id,
  });
  if (!options.success) throw new Error("Invalid video edit settings.");
  const [source, output, take] = await Promise.all([
    ctx.db.getRenderById(render_id),
    ctx.db.getRenderById(edit_render_id),
    take_id ? ctx.db.getTake(take_id) : null,
  ]);
  if (
    !source?.path ||
    (source.kind !== "master" &&
      source.kind !== "visualizer" &&
      !(
        source.kind === "edit" &&
        (isHistoryOperation(operation) || source.path.endsWith(".mp4"))
      )) ||
    (isHistoryOperation(operation) && source.kind !== "edit") ||
    output?.kind !== "edit" ||
    [source, output, ...(take ? [take] : [])].some(
      (row) =>
        row.version_id !== ctx.version.id || row.owner_id !== ctx.job.owner_id,
    )
  )
    throw new Error("The source or destination does not belong to this song.");
  const result = (
    preview_path: string,
    subtitle_path: string | null,
    interchange_path: string | null,
    warnings = output.edit_warnings ?? [],
  ) => ({
    edit: {
      render_id: output.id,
      download_path: `edit-files/${output.id}`,
      warnings,
      preview_path,
      subtitle_path,
      interchange_path,
    },
  });
  if (output.path && output.preview_path)
    return result(
      output.preview_path,
      output.subtitle_path ?? null,
      output.interchange_path ?? null,
    );
  const edit = { operation, ...options.data } as VideoEdit;
  await ctx.progress(10);
  const { path, subtitles, workspace, warnings } = await editVideo(
    ctx.ws.root,
    source.path,
    edit,
    take?.lyric_timing,
    ctx.signal,
    ctx.progress,
    ctx.job.edit_attempt,
  );
  const prefix = `previews/${ctx.job.owner_id}/${ctx.project.id}/${ctx.version.lang}/${output.id}/${basename(workspace)}/`;
  const uploaded: string[] = [];
  const upload = async (key: string, file: string, type: string) => {
    ctx.signal.throwIfAborted();
    uploaded.push(key);
    await ctx.storage.upload(key, file, type);
  };
  let savePending = false;
  try {
    ctx.signal.throwIfAborted();
    await ctx.progress(85);
    const media = subtitles ? join(workspace, "source.mp4") : path;
    let preview = prefix + basename(media);
    if ((await stat(media)).size > 15 * 1024 * 1024) {
      const name = `edit-${output.id}-preview.mp4`;
      preview = prefix + name;
      const proxy = join(workspace, name);
      await makeRenderPreview(ctx, media, proxy);
      await upload(preview, proxy, "video/mp4");
      await rm(proxy, { force: true });
    } else await upload(preview, media, "video/mp4");
    const interchange = subtitles ? prefix + basename(path) : null;
    if (subtitles && interchange) {
      await upload(interchange, path, "application/xml");
      await upload(prefix + "edit.srt", subtitles, "text/plain");
    }
    ctx.signal.throwIfAborted();
    const files = result(
      preview,
      subtitles ? prefix + "edit.srt" : null,
      interchange,
      warnings,
    );
    savePending = true;
    const saved = await ctx.db.saveVideoEdit(ctx.job, output.id, {
      path,
      edit_has_history: true,
      edit_warnings: files.edit.warnings,
      preview_path: preview,
      subtitle_path: files.edit.subtitle_path,
      interchange_path: interchange,
    });
    if (!saved) throw Error("Video edit claim expired.");
    return files;
  } catch (error) {
    // A lost response leaves publication undecided. Passing null closes the
    // attempt under the same row lock before we remove its files.
    if (
      savePending &&
      !(await ctx.db.saveVideoEdit(ctx.job, output.id, null).catch(() => false))
    )
      throw error;
    await Promise.allSettled([
      rm(workspace, { recursive: true, force: true }),
      Promise.resolve().then(() => ctx.storage.remove?.(uploaded)),
    ]);
    throw error;
  }
};
