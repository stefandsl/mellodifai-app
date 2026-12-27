import { rm, stat } from "node:fs/promises";
import { basename } from "node:path";
import { type VideoEdit, videoEditInputs } from "@mellodifai/shared";
import { z } from "zod";
import type { StageHandler } from "../loop.js";
import { editVideo } from "../video-edit/engine.js";
import { uploadRenderPreview } from "./render.js";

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
      !(source.kind === "edit" && source.path.endsWith(".mp4"))) ||
    output?.kind !== "edit" ||
    [source, output, ...(take ? [take] : [])].some(
      (row) =>
        row.version_id !== ctx.version.id || row.owner_id !== ctx.job.owner_id,
    )
  )
    throw new Error("The source or destination does not belong to this song.");
  const prefix = `previews/${ctx.job.owner_id}/${ctx.project.id}/${ctx.version.lang}/${output.id}/`;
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
  );
  try {
    ctx.signal.throwIfAborted();
    await ctx.progress(85);
    const media = subtitles ? source.path : path;
    let preview = subtitles ? source.preview_path : null;
    if (!preview) {
      if ((await stat(media)).size > 15 * 1024 * 1024) {
        preview = await uploadRenderPreview(
          ctx,
          media,
          `edit-${output.id}-preview.mp4`,
        );
      } else {
        preview = prefix + (subtitles ? "source.mp4" : basename(path));
        await ctx.storage.upload(preview, media, "video/mp4");
      }
    }
    const interchange = subtitles ? prefix + basename(path) : null;
    if (subtitles && interchange) {
      await ctx.storage.upload(interchange, path, "application/xml");
      await ctx.storage.upload(prefix + "edit.srt", subtitles, "text/plain");
    }
    ctx.signal.throwIfAborted();
    const files = result(
      preview,
      subtitles ? prefix + "edit.srt" : null,
      interchange,
      warnings,
    );
    await ctx.db.patchRender(output.id, {
      path,
      edit_warnings: files.edit.warnings,
      preview_path: preview,
      subtitle_path: files.edit.subtitle_path,
      interchange_path: interchange,
    });
    return files;
  } catch (error) {
    await rm(workspace, { recursive: true, force: true });
    throw error;
  }
};
