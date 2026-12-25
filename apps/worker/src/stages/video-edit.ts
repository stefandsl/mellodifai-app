import { stat } from "node:fs/promises";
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
    (source.kind !== "master" && source.kind !== "visualizer") ||
    output?.kind !== "edit" ||
    [source, output, ...(take ? [take] : [])].some(
      (row) =>
        row.version_id !== ctx.version.id || row.owner_id !== ctx.job.owner_id,
    )
  )
    throw new Error("The source or destination does not belong to this song.");
  if (output.path) return {};
  const edit = { operation, ...options.data } as VideoEdit;
  const { path, subtitles } = await editVideo(
    ctx.ws.root,
    source.path,
    edit,
    take?.lyric_timing,
    ctx.signal,
  );
  const prefix = `previews/${ctx.job.owner_id}/${ctx.project.id}/${ctx.version.lang}/${output.id}/`;
  let preview = prefix + basename(path);
  if (!subtitles && (await stat(path)).size > 15 * 1024 * 1024) {
    preview = await uploadRenderPreview(
      ctx,
      path,
      `edit-${output.id}-preview.mp4`,
    );
  } else {
    await ctx.storage.upload(
      preview,
      path,
      subtitles ? "application/xml" : "video/mp4",
    );
  }
  if (subtitles)
    await ctx.storage.upload(prefix + "edit.srt", subtitles, "text/plain");
  await ctx.db.patchRender(output.id, {
    path,
    preview_path: preview,
    subtitle_path: subtitles ? prefix + "edit.srt" : null,
  });
  return {};
};
