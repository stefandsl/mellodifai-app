import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
} from "node:fs/promises";
import { extname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  type LyricPack,
  LyricPackSchema,
  privacyVersionStatus,
  publicationDefaults,
  STAGE_STATUS,
  type Stage,
  songMood,
  sungLineCount,
} from "@mellodifai/shared";
import type { StageContext, StageRegistry, StageResult } from "../loop.js";
import { workerTempDir } from "../runtime.js";
import { makeCovers, makeThumbnail } from "../stages/art.js";
import {
  decodedFrames,
  encode,
  probeSeconds,
  splice,
} from "../stages/audio-util.js";
import { embeddedCover } from "../stages/import-audio.js";
import { renderMotionEdit } from "../stages/motion-edit.js";
import {
  genreOf,
  LANGUAGE_NAMES,
  musicVideoPlan,
  type SongTiming,
  storyboardPlan,
} from "../stages/music-video.js";
import { assertPublishRender, jobPublication } from "../stages/publish.js";
import { sectionFile } from "../stages/replace-section.js";
import { resolveStoryboardPath, songStoryboard } from "../stages/storyboard.js";
import { takeAudio } from "../stages/take-audio.js";
import { key, renderAssetPath, upload, writePack } from "../stages/utils.js";
import { createFakeRemakeStages } from "./remake.js";

// 8 s of intro, one two-bar line of three words per sung line (at most eight), 8 s of outro.
export function fakeMusicVideoTiming(lyrics: string): SongTiming {
  const sung = lyrics
    .split(/\r?\n/u)
    .filter((line) => line.trim() && !line.trim().startsWith("["))
    .slice(0, 8);
  const duration = 16 + sung.length * 4;
  const beats = Array.from({ length: duration * 2 }, (_, i) => i * 0.5);
  const lines = sung.map((text, i) => {
    const t = 8 + i * 4;
    const [a = "la", b = "la", c = "la"] = text.trim().split(/\s+/u);
    return {
      section: "Verse 1",
      text,
      words: [
        { w: a, start: t + 0.05, end: t + 0.9 },
        { w: b, start: t + 1.0, end: t + 1.9 },
        { w: c, start: t + 2.1, end: t + 3.3 },
      ],
    };
  });
  return {
    duration,
    fps: 10,
    beats,
    downbeats: beats.filter((_, i) => i % 4 === 0),
    sections: [
      { name: "Intro", start: 0, end: 8 },
      { name: "Verse 1", start: 8, end: duration - 8 },
      { name: "Outro", start: duration - 8, end: duration },
    ],
    lines,
  };
}

export const fakePack: LyricPack = {
  title: "A little brighter",
  lyrics: [
    "[Verse 1]",
    ...Array.from({ length: 80 }, (_, i) => `A little brighter, line ${i + 1}`),
  ].join("\n"),
  style: "Bright pop",
  exclude: "",
  settings: {
    model: "V6",
    vocalGender: "f",
    styleWeight: 0.7,
    weirdness: 0.35,
    variety: 1,
    duration: 60,
  },
  displayMap: {},
  l10n: {},
};

// Generated once per registry, in a temporary directory outside the repository.
export async function createFakeMedia(
  context: StageContext,
  tempRoot = workerTempDir(),
) {
  await mkdir(tempRoot, { recursive: true });
  const root = await mkdtemp(join(tempRoot, "fake-media-"));
  const audio = join(root, "take.mp3");
  const video = join(root, "video.mp4");
  const thumbnail = join(root, "thumbnail.png");
  const run = async (args: string[]) => {
    const result = await context.engine.run(
      "ffmpeg",
      ["-hide_banner", "-loglevel", "error", "-y", ...args],
      { cwd: process.cwd() },
    );
    if (result.code !== 0) throw new Error("Fake media generation failed");
  };
  const audioArgs = [
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=1000:duration=10",
    "-c:a",
    "libmp3lame",
    "-b:a",
    "128k",
    audio,
  ];
  try {
    await run(audioArgs);
  } catch {
    // Conda's Windows FFmpeg build has MediaFoundation MP3 but no libmp3lame.
    await run(audioArgs.map((arg) => (arg === "libmp3lame" ? "mp3_mf" : arg)));
  }
  await run([
    "-f",
    "lavfi",
    "-i",
    "color=c=0x3154aa:s=1280x720:r=30:d=10",
    "-i",
    audio,
    "-t",
    "10",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    "30",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    video,
  ]);
  await run([
    "-f",
    "lavfi",
    "-i",
    "color=c=0x3154aa:s=1280x720",
    "-frames:v",
    "1",
    "-update",
    "1",
    thumbnail,
  ]);
  return { root, audio, video, thumbnail };
}

export function createFakeStages(
  options: {
    tempRoot?: string;
    sleep?: (context: StageContext) => Promise<void>;
  } = {},
): StageRegistry {
  let media: ReturnType<typeof createFakeMedia> | undefined;
  const next: Partial<Record<Stage, Stage>> = {
    timing: "storyboard",
    storyboard: "render_master",
    render_master: "render_hook",
    render_hook: "qa",
    qa: "art",
  };
  const registry: StageRegistry = {};
  const names: Stage[] = [
    "draft_lyrics",
    "generate_song",
    "timing",
    "storyboard",
    "render_master",
    "render_hook",
    "qa",
    "art",
    "publish",
    "set_privacy",
    "stems",
    "visualizer",
    "replace_section",
    "import_audio",
    "align_lyrics",
    "music_video_plan",
  ];
  for (const stage of names)
    registry[stage] = async (ctx) => {
      await (options.sleep
        ? options.sleep(ctx)
        : setTimeout(1000, undefined, { signal: ctx.signal }));
      ctx.signal.throwIfAborted();
      media ??= createFakeMedia(ctx, options.tempRoot).catch(
        (error: unknown) => {
          media = undefined;
          throw error;
        },
      );
      const fixtures = await media;
      const renderAttempt = ctx.version.render_attempt ?? 1;
      const result: StageResult = { patch: { render_attempt: renderAttempt } };
      const copy = async (source: string, target: string, type: string) => {
        await copyFile(source, target);
        return upload(ctx, target, type);
      };
      switch (stage) {
        case "align_lyrics": {
          const id = ctx.job.payload?.take_id;
          const take = id
            ? (await ctx.db.getTakes(ctx.version.id)).find(
                (item) => item.id === id,
              )
            : null;
          if (id && !take) throw new Error("Take not found");
          const lyric_timing = {
            source: "whisper",
            lines: [
              {
                text: "A little brighter",
                start: 0,
                end: 2,
                words: [
                  { word: "A", start: 0, end: 0.5 },
                  { word: "little", start: 0.5, end: 1 },
                  { word: "brighter", start: 1, end: 2 },
                ],
              },
            ],
          };
          if (take) await ctx.db.patchTake(take.id, { lyric_timing });
          else await ctx.db.patchVersion(ctx.version.id, { lyric_timing });
          break;
        }
        case "music_video_plan": {
          // The real planner on a synthetic 120 BPM timing of the first sung lines; no ffmpeg.
          const pack = LyricPackSchema.parse(ctx.version.lyric_pack);
          const plan = musicVideoPlan(fakeMusicVideoTiming(pack.lyrics), {
            genre: genreOf(pack.style),
          });
          await ctx.db.musicVideo.savePlan(
            ctx.version.id,
            storyboardPlan(plan, {
              title: pack.title.trim() || "Untitled",
              language: LANGUAGE_NAMES[ctx.version.lang],
            }),
          );
          return {};
        }
        case "draft_lyrics": {
          const title =
            ((ctx.project.song_settings ?? {}) as { title?: string }).title ||
            ctx.project.topic;
          const brief = ctx.project.brief?.trim() ?? "";
          const pack = {
            ...fakePack,
            title,
            lyrics: [
              ...(brief ? [brief] : []),
              "[Verse 1]",
              ...Array.from(
                { length: Math.max(0, 80 - sungLineCount(brief)) },
                (_, i) => `${title}, line ${i + 1}`,
              ),
            ].join("\n"),
            style: ctx.project.style || fakePack.style,
          };
          await writePack(ctx, pack);
          result.patch = { ...result.patch, lyric_pack: pack };
          result.versionStatus = "lyrics_review";
          break;
        }
        case "generate_song": {
          await writePack(ctx, LyricPackSchema.parse(ctx.version.lyric_pack));
          for (const n of [1, 2]) {
            const path = await copy(
              fixtures.audio,
              join(ctx.ws.outDir, `take-${n}.mp3`),
              "audio/mpeg",
            );
            await ctx.db.createTake({
              ...(ctx.version.owner_id
                ? { owner_id: ctx.version.owner_id }
                : {}),
              version_id: ctx.version.id,
              take_number: n,
              generation: ctx.version.generation_count ?? 1,
              kie_task_id: `fake-${ctx.version.id}`,
              duration_samples: await decodedFrames(ctx, fixtures.audio),
              audio_preview_path: path,
              // Take 1 reads clearly better, so the studio shows a suggestion in fake mode.
              scores: {
                fidelity: n === 1 ? 0.92 : 0.74,
                duration: 30,
                endDropDb: 30,
                weakSections: [],
                truncated: false,
              },
            });
          }
          result.versionStatus = "takes_review";
          break;
        }
        case "timing": {
          const pack = LyricPackSchema.parse(ctx.version.lyric_pack);
          const sung = pack.lyrics
            .split(/\r?\n/u)
            .filter((line) => line.trim() && !line.startsWith("["));
          const timing = {
            duration: 10,
            lines: sung.map((text, i) => ({
              section:
                i < 20
                  ? "Verse 1"
                  : i < 40
                    ? "Chorus"
                    : i < 60
                      ? "Verse 2"
                      : "Final Chorus",
              text,
              words: [{ w: text, start: i / 8, end: (i + 1) / 8 }],
            })),
          };
          const path = join(
            ctx.ws.publicDir,
            "data",
            ctx.version.lang,
            "timing.json",
          );
          await writeFile(path, JSON.stringify(timing));
          result.patch = {
            ...result.patch,
            timing_path: path,
            qa_flags: [
              { kind: "crushed_words", count: 0 },
              { kind: "timing_duration", value: 10 },
            ],
          };
          result.versionStatus = "producing";
          break;
        }
        case "storyboard": {
          const pack = LyricPackSchema.parse(ctx.version.lyric_pack);
          const currentRender = await ctx.db.getRender(
            ctx.version.id,
            "master",
          );
          const saved = (
            currentRender?.qa_results as {
              assets?: {
                storyboard_path?: unknown;
                storyboard_sections?: unknown;
              };
            } | null
          )?.assets;
          const path = join(
            ctx.ws.publicDir,
            "data",
            ctx.version.lang,
            "storyboard.json",
          );
          const archived = join(
            ctx.ws.publicDir,
            "data",
            ctx.version.lang,
            `storyboard-${renderAttempt}.json`,
          );
          if (renderAttempt > 1 && typeof saved?.storyboard_path === "string") {
            const source = resolveStoryboardPath(
              saved.storyboard_path,
              ctx.ws.publicDir,
              ctx.version.lang,
            );
            await copyFile(source, archived);
            await copyFile(archived, path);
            result.patch = {
              ...result.patch,
              storyboard_path: archived,
              storyboard_sections: saved.storyboard_sections,
            };
            break;
          }
          const timing = JSON.parse(
            await readFile(
              join(ctx.ws.publicDir, "data", ctx.version.lang, "timing.json"),
              "utf8",
            ),
          );
          const { storyboard, sections } = songStoryboard(
            timing,
            pack.title,
            ctx.version.lang,
            songMood(
              ctx.project.mood,
              (ctx.project.song_settings as { mood?: string } | null)?.mood,
              pack.style,
            ),
          );
          await writeFile(path, JSON.stringify(storyboard));
          await copyFile(path, archived);
          result.patch = {
            ...result.patch,
            storyboard_path: archived,
            storyboard_sections: sections,
          };
          break;
        }
        case "render_master":
        case "render_hook": {
          const kind = stage === "render_master" ? "master" : "hook";
          const path = join(
            ctx.ws.renderDir,
            kind === "master" ? "video.mp4" : "hook.mp4",
          );
          await copyFile(fixtures.video, path);
          const preview = await copy(
            fixtures.video,
            join(ctx.ws.renderDir, `${kind}-preview.mp4`),
            "video/mp4",
          );
          await ctx.db.upsertRender({
            ...(ctx.version.owner_id ? { owner_id: ctx.version.owner_id } : {}),
            version_id: ctx.version.id,
            render_attempt: ctx.version.render_attempt ?? 1,
            kind,
            path,
            preview_path: preview,
          });
          await ctx.progress(100);
          break;
        }
        case "qa": {
          const render = await ctx.db.getRender(ctx.version.id, "master");
          if (!render) throw new Error("Fake master is missing");
          await ctx.db.patchRender(render.id, {
            qa_results: {
              ...((render.qa_results as { assets?: unknown } | null)?.assets
                ? { assets: (render.qa_results as { assets: unknown }).assets }
                : {}),
              gates: [
                "integrated_loudness",
                "true_peak",
                "crushed_words",
                "duration",
              ].map((name) => ({ name, pass: true })),
              informational: [
                {
                  name: "contact_sheet",
                  path: await copy(
                    fixtures.thumbnail,
                    join(ctx.ws.renderDir, "contact-sheet.png"),
                    "image/png",
                  ),
                },
              ],
            },
          });
          break;
        }
        case "art": {
          const master = await ctx.db.getRender(ctx.version.id, "master");
          if (!master) throw new Error("Fake master is missing");
          const saved = (
            master.qa_results as {
              assets?: { thumbnail_path?: unknown };
            } | null
          )?.assets;
          const oldThumbnail = saved?.thumbnail_path;
          let thumbnailPath: string;
          if (
            renderAttempt > 1 &&
            typeof oldThumbnail === "string" &&
            renderAssetPath(
              ctx,
              renderAttempt - 1,
              oldThumbnail,
              /^thumbnail(?:-1280x720)?\.(?:png|jpg|jpeg|webp)$/u,
            )
          ) {
            if (!ctx.storage.download)
              throw new Error("Thumbnail download unavailable");
            const extension = extname(oldThumbnail);
            const local = join(ctx.ws.renderDir, `thumbnail${extension}`);
            await ctx.storage.download(oldThumbnail, local);
            thumbnailPath = await upload(
              ctx,
              local,
              extension === ".webp"
                ? "image/webp"
                : extension === ".png"
                  ? "image/png"
                  : "image/jpeg",
            );
          } else thumbnailPath = await makeThumbnail(ctx, fixtures.thumbnail);
          await writeFile(
            join(ctx.ws.renderDir, `${ctx.version.lang}.srt`),
            "1\n00:00:00,000 --> 00:00:10,000\nA little brighter\n",
          );
          await upload(
            ctx,
            join(ctx.ws.renderDir, `${ctx.version.lang}.srt`),
            "application/x-subrip",
          );
          // The real cover candidates from the fake master's own frames (ffmpeg and PIL, free).
          const covers = master.path
            ? await makeCovers(
                ctx,
                master.path,
                join(ctx.ws.renderDir, `${ctx.version.lang}.srt`),
              )
            : [];
          await ctx.db.patchRender(master.id, {
            qa_results: {
              ...((master.qa_results as Record<string, unknown> | null) ?? {}),
              assets: {
                ...saved,
                storyboard_path: ctx.version.storyboard_path,
                thumbnail_path: thumbnailPath,
                cover_candidates: covers,
                chosen_take_id: ctx.version.chosen_take_id,
                lyric_pack: ctx.version.lyric_pack,
                storyboard_sections: ctx.version.storyboard_sections,
                title: LyricPackSchema.parse(ctx.version.lyric_pack).title,
                lang: ctx.version.lang,
                mood: songMood(
                  ctx.project.mood,
                  (ctx.project.song_settings as { mood?: string } | null)?.mood,
                  LyricPackSchema.parse(ctx.version.lyric_pack).style,
                ),
              },
            },
          });
          result.versionStatus = "video_review";
          break;
        }
        case "publish": {
          const renderId = (ctx.job.payload as { render_id?: string } | null)
            ?.render_id;
          const render = renderId
            ? await ctx.db.getRenderById(renderId)
            : await ctx.db.getRender(ctx.version.id, "master");
          await assertPublishRender(ctx, render);
          if (!render)
            throw new Error("approved current publish render required");
          if (!(await ctx.db.getPublicationForRender(render.id))) {
            const assets = (
              render.qa_results as {
                assets?: {
                  lyric_pack?: unknown;
                  lang?: string;
                  storyboard_sections?: unknown;
                  mood?: string;
                };
              } | null
            )?.assets;
            const pack = LyricPackSchema.parse(
              assets?.lyric_pack ?? ctx.version.lyric_pack,
            );
            const defaults = publicationDefaults(
              pack.title,
              pack.lyrics,
              assets?.lang ?? ctx.version.lang,
              assets?.storyboard_sections ?? ctx.version.storyboard_sections,
              assets?.mood ?? "",
            );
            await ctx.db.createPublication({
              ...(ctx.version.owner_id
                ? { owner_id: ctx.version.owner_id }
                : {}),
              render_id: render.id,
              youtube_video_id: "fake-video",
              privacy: "private",
              upload_state: "uploaded",
              privacy_applied: "private",
              metadata: {
                ...defaults,
                ...((ctx.job.payload?.metadata ?? {}) as Record<
                  string,
                  unknown
                >),
                defaultLanguage: ctx.version.lang,
                defaultAudioLanguage: ctx.version.lang,
              },
            });
          }
          result.versionStatus = "approved";
          break;
        }
        case "set_privacy": {
          const publication = await jobPublication(ctx);
          if (!publication?.confirmed_at || !publication.confirmed_by)
            throw new Error(
              "publication must be confirmed before changing privacy",
            );
          if (
            publication.privacy === "scheduled" &&
            (!publication.publish_at ||
              Date.parse(publication.publish_at) <= Date.now())
          )
            throw new Error("Scheduled publish_at must be in the future");
          if (publication.upload_state !== "uploaded")
            throw new Error("Worker uploaded publication required");
          await ctx.db.patchPublication(publication.id, {
            privacy_applied: publication.privacy,
          });
          result.versionStatus = privacyVersionStatus(publication.privacy);
          break;
        }
        case "stems": {
          // The fake tone stands in for every stem; same shape as stages/stems.ts writes.
          const takeId =
            ((ctx.job.payload ?? {}) as { take_id?: string }).take_id ??
            ctx.version.chosen_take_id;
          if (!takeId) throw new Error("Fake stems need a chosen take");
          const tracks: Record<string, { path: string; peaks: number[] }> = {};
          for (const name of ["vocals", "drums", "bass", "other"])
            tracks[name] = {
              path: await copy(
                fixtures.audio,
                join(ctx.ws.outDir, `stems-${takeId}-${name}.mp3`),
                "audio/mpeg",
              ),
              peaks: Array.from({ length: 600 }, () => 0.5),
            };
          await ctx.db.patchTake(takeId, {
            stems: {
              model: "htdemucs",
              format: "mp3",
              bitrate: 192,
              duration: 10,
              seconds: 1,
              created_at: new Date().toISOString(),
              tracks,
            },
          });
          return {};
        }
        case "visualizer": {
          // The fixture video stands in for the render, under the names stages/visualizer.ts uses.
          const renderId = ((ctx.job.payload ?? {}) as { render_id?: string })
            .render_id;
          const render = renderId ? await ctx.db.getRenderById(renderId) : null;
          if (!render?.aspect)
            throw new Error("Fake visualizer needs its render");
          const name = `visualizer-${render.aspect.replace(":", "x")}`;
          const preview = await copy(
            fixtures.video,
            join(ctx.ws.renderDir, `${name}.mp4`),
            "video/mp4",
          );
          await copy(
            fixtures.thumbnail,
            join(ctx.ws.renderDir, `${name}.jpg`),
            "image/jpeg",
          );
          await ctx.db.patchRender(render.id, {
            path: join(ctx.ws.renderDir, `${name}.mp4`),
            preview_path: preview,
          });
          await ctx.progress(100, "Video pronto");
          return {};
        }
        case "replace_section": {
          // The fake tone stands in for both alternatives, as stages/replace-section.ts stores them.
          const editId = ((ctx.job.payload ?? {}) as { edit_id?: string })
            .edit_id;
          const edit = editId ? await ctx.db.getSectionEdit(editId) : null;
          if (!edit) throw new Error("Fake rewrite needs its request");
          if (edit.engine === "motion") {
            const take = await ctx.db.getTake(edit.take_id);
            if (!take) throw new Error("Missing motion source");
            return renderMotionEdit(
              ctx,
              edit,
              take,
              async (_prompt, text, frames) => [
                {
                  start: 0,
                  end: frames,
                  text,
                  accent: "#bb88ff",
                  position: "center",
                  motion: "rise",
                },
              ],
            );
          }
          const alternatives = [];
          if (edit.start_sample != null && edit.end_sample != null) {
            const take = (await ctx.db.getTakes(ctx.version.id)).find(
              (t) => t.id === edit.take_id,
            );
            if (!take) throw new Error("Fake range needs a source take");
            const dir = join(ctx.ws.root, "sections", edit.id);
            await mkdir(dir, { recursive: true });
            await mkdir(join(ctx.ws.outDir, "sections"), { recursive: true });
            const source = await takeAudio(ctx, take, dir);
            const duration = await probeSeconds(ctx, source);
            const start = edit.start_sample / 48000;
            const end = edit.end_sample / 48000;
            for (const n of [1, 2]) {
              const part = join(dir, `tone-${n}.flac`);
              await ctx.engine.run(
                "ffmpeg",
                [
                  "-y",
                  "-f",
                  "lavfi",
                  "-i",
                  `sine=frequency=${350 * n}:sample_rate=48000:duration=${end - start + 1}`,
                  part,
                ],
                { cwd: dir, outputs: [part] },
              );
              const master = sectionFile(ctx.ws.outDir, edit.id, n - 1);
              await splice(ctx, source, part, master, {
                start,
                end,
                duration,
                offset: start,
                crossfade: 0.125,
                gainDb: 0,
              });
              const preview = join(dir, `section-${edit.id}-${n}.mp3`);
              await encode(ctx, master, preview, { mp3: 128 });
              alternatives.push({
                duration_samples:
                  take.duration_samples ?? Math.round(duration * 48000),
                path: await upload(ctx, preview, "audio/mpeg"),
                duration,
              });
            }
          } else
            for (const n of [1, 2])
              alternatives.push({
                path: await copy(
                  fixtures.audio,
                  join(
                    ctx.ws.outDir,
                    `section-${edit.id.slice(0, 8)}-${n}.mp3`,
                  ),
                  "audio/mpeg",
                ),
                duration: 10,
              });
          await ctx.db.patchSectionEdit(edit.id, { alternatives });
          await ctx.progress(100, "Alternative pronte");
          return {};
        }
        case "import_audio": {
          // The free part of the real import runs on the uploaded file, so its artwork becomes
          // the cover; Whisper's hearing (paid) stays fake.
          const uploaded = (ctx.job.payload as { upload?: unknown } | null)
            ?.upload;
          let cover: string | null = null;
          if (typeof uploaded === "string" && ctx.storage.download) {
            const source = join(ctx.ws.root, `import${extname(uploaded)}`);
            await ctx.storage.download(uploaded, source, "uploads");
            cover = await embeddedCover(
              ctx,
              source,
              join(ctx.ws.outDir, "take-1-cover.jpg"),
            );
          }
          const take = await ctx.db.createTake({
            ...(ctx.version.owner_id ? { owner_id: ctx.version.owner_id } : {}),
            version_id: ctx.version.id,
            generation: ctx.version.generation_count ?? 1,
            take_number: 1,
            engine: "import",
            duration_samples: await decodedFrames(ctx, fixtures.audio),
            audio_preview_path: await copy(
              fixtures.audio,
              join(ctx.ws.outDir, "take-1-preview.mp3"),
              "audio/mpeg",
            ),
            cover_path: cover,
            source: { kind: "import" },
          });
          return {
            versionStatus: "audio_ready",
            patch: { chosen_take_id: take.id },
          };
        }
      }
      const following = next[stage];
      const status = STAGE_STATUS[stage];
      if (status) result.versionStatus = status;
      if (following)
        result.enqueue = [
          {
            stage: following,
            idempotencyKey: key(following, {
              ...ctx,
              version: { ...ctx.version, render_attempt: renderAttempt },
            }),
          },
        ];
      return result;
    };
  return registry;
}
export const fakeStages: StageRegistry = {
  ...createFakeStages(),
  ...createFakeRemakeStages(),
};
