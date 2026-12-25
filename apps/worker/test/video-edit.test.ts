import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { mediaTool } from "@mellodifai/shared/media-tools";
import { expect, it, vi } from "vitest";
import { InMemoryDb } from "../src/db.js";
import type { StageContext } from "../src/loop.js";
import { workerTempDir } from "../src/runtime.js";
import { videoEdit } from "../src/stages/video-edit.js";
import { editorEnvironment, timedWords } from "../src/video-edit/engine.js";

it("keeps measured word boundaries and evenly divides only line-level timings", () => {
  expect(
    timedWords({
      source: "kie",
      lines: [
        {
          text: "First line",
          start: 0,
          end: 2,
          words: [
            { word: "First", start: 0.1, end: 0.5 },
            { word: "line", start: 0.9, end: 1.9 },
          ],
        },
        { text: " Two   words ", start: 2, end: 5 },
        { text: "", start: 5, end: 5 },
      ],
    }),
  ).toEqual([
    [
      { text: "First", startSec: 0.1, endSec: 0.5 },
      { text: "line", startSec: 0.9, endSec: 1.9 },
    ],
    [
      { text: "Two", startSec: 2, endSec: 3.5 },
      { text: "words", startSec: 3.5, endSec: 5 },
    ],
    [],
  ]);
  expect(timedWords(null)).toEqual([]);
});

it("requires a workspace outside C and pins all temporary paths and the media tool", () => {
  for (const bad of ["", "relative", "C:/tmp", "c:\\data"])
    expect(() => editorEnvironment(bad)).toThrow("data folder");
  const root = workerTempDir();
  const env = editorEnvironment(root, {
    MDF_FFMPEG: process.execPath,
    TEMP: "C:/tmp",
  });
  expect(env).toMatchObject({
    MAKEMYCLIP_WORKSPACE: root,
    TEMP: root,
    TMP: root,
    TMPDIR: root,
    MAKEMYCLIP_FFMPEG_PATH: process.execPath,
  });
});

it("exports a tiny clip and subtitles to its own render and reuses a completed job", async () => {
  const base = workerTempDir();
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "edit-stage-"));
  try {
    const source = join(root, "source.mp4");
    const db = new InMemoryDb();
    const version_id = randomUUID(),
      owner_id = randomUUID(),
      render_id = randomUUID(),
      edit_render_id = randomUUID(),
      take_id = randomUUID();
    db.renders.push(
      { id: render_id, kind: "master", path: source, version_id, owner_id },
      { id: edit_render_id, kind: "edit", version_id, owner_id },
    );
    db.takes.push({
      id: take_id,
      version_id,
      owner_id,
      lyric_timing: {
        source: "timing",
        lines: [{ text: "Hello world", start: 0, end: 0.9 }],
      },
    });
    const upload = vi.fn(async () => {});
    const ctx = {
      db,
      job: {
        owner_id,
        payload: {
          operation: "video_export_interchange",
          params: { format: "fcpxml" },
          render_id,
          edit_render_id,
          take_id,
        },
      },
      version: { id: version_id, lang: "en" },
      project: { id: randomUUID() },
      ws: { root },
      signal: new AbortController().signal,
      storage: { upload },
    } as unknown as StageContext;
    await expect(
      videoEdit({ ...ctx, job: { ...ctx.job, owner_id: randomUUID() } }),
    ).rejects.toThrow("does not belong to this song");
    expect(upload).not.toHaveBeenCalled();
    let ffmpeg: string;
    try {
      ffmpeg = mediaTool("ffmpeg");
    } catch {
      expect(() => editorEnvironment(root)).toThrow(
        "could not find the app's FFmpeg",
      );
      return;
    }
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=size=96x64:duration=1",
      "-c:v",
      "libx264",
      source,
    ]);
    await videoEdit(ctx);
    const edited = await db.getRenderById(edit_render_id);
    expect(await readFile(edited?.path ?? "", "utf8")).toContain("<fcpxml");
    expect(
      await readFile(join(edited!.path!, "..", "edit.srt"), "utf8"),
    ).toMatch(/Hello[\s\S]*world/i);
    expect(db.renders[0]?.path).toBe(source);
    await videoEdit(ctx);
    expect(upload).toHaveBeenCalledTimes(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
