import { copyFile, mkdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import type { SectionEdit, Take } from "../db.js";
import type { StageContext } from "../loop.js";
import { generateScenes, pictureRange, renderMotion } from "./motion-render.js";
import type { SceneModel } from "./motion-scenes.js";
import { preview } from "./render.js";

export async function renderMotionEdit(
  ctx: StageContext,
  edit: SectionEdit,
  take: Take,
  model?: SceneModel,
) {
  const {
    start_sample: start,
    end_sample: end,
    motion_prompt: prompt,
    motion_render_id: id,
  } = edit;
  if (
    start == null ||
    end == null ||
    !prompt ||
    !id ||
    !take.audio_preview_path ||
    !take.duration_samples
  )
    throw new Error("Incomplete motion edit");
  const dir = join(ctx.ws.outDir, "sections");
  await mkdir(dir, { recursive: true });
  const parent =
    take.source?.kind === "motion" ? z.uuid().parse(take.source.edit_id) : null;
  const base = parent ? z.uuid().parse(take.source?.base_edit) : edit.id;
  const clean = join(dir, `${base}-picture.mkv`);
  if (!parent) {
    const render = await ctx.db.getRenderById(id);
    if (!render?.path || render.version_id !== ctx.version.id)
      throw new Error("Missing source picture");
    const path = await realpath(render.path);
    const rel = relative(await realpath(ctx.ws.root), path);
    if (!rel || rel.startsWith("..") || isAbsolute(rel))
      throw new Error("Picture outside workspace");
    await copyFile(path, clean);
  }
  const source = parent ? join(dir, `${parent}-motion.mkv`) : clean;
  const range = await pictureRange(source, start, end);
  const scenes = await generateScenes(
    prompt,
    edit.section_lyrics,
    range.end - range.first,
    model,
  );
  const output = join(dir, `${edit.id}-motion.mkv`);
  await renderMotion({
    source,
    clean,
    dir,
    output,
    scenes,
    startSample: start,
    endSample: end,
    signal: ctx.signal,
  });
  const path = await preview(ctx, output, `motion-${edit.id}.mp4`);
  await ctx.db.patchSectionEdit(edit.id, {
    alternatives: [
      {
        scenes,
        base_edit: base,
        motion_preview: path,
        path: take.audio_preview_path,
        duration_samples: take.duration_samples,
        duration: take.duration_samples / 48000,
        lyric_timing: take.lyric_timing,
      },
    ],
  });
  return {};
}
