import { execFile } from "node:child_process";
import { readFile, stat, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  appendOp,
  applyVerbs,
  buildMediaMap,
  type CompositionVerb,
  DEFAULT_VERB_TRACK,
  emptyComposition,
  exportTimelines,
  findClip,
  ingest,
  readComposition,
  type VerbContext,
  writeComposition,
} from "@makemyclip/editor";
import type { VideoEdit } from "@mellodifai/shared";
import type { timedWords } from "./engine.js";

async function run() {
  const {
    input,
    edit,
    lines,
    range,
  }: {
    input: string;
    edit: VideoEdit;
    range: { fromIndex: number; toIndex: number } | null;
    lines: ReturnType<typeof timedWords>;
  } = JSON.parse(await readFile("edit.json", "utf8"));
  const { mediaId, ref } = await ingest({ path: input });
  if (!ref.video) throw new Error("Missing video");
  await appendOp({
    tool: "ingest",
    args: { path: input },
    result: { mediaId, ref },
  });
  await writeComposition(
    emptyComposition({
      width: ref.video.width,
      height: ref.video.height,
      fps: Math.round(ref.video.fps) || 30,
    }),
  );
  const file = await stat(input);
  const words = lines.flat();
  const ctx: VerbContext = {
    defaultTrack: DEFAULT_VERB_TRACK,
    readTimeline: readComposition,
    media: buildMediaMap,
    mediaRefs: async () => new Map([[mediaId, ref]]),
    ingest: async () => ({
      mediaId,
      durationSec: ref.durationSec,
      path: input,
      hasAudio: !!ref.audio,
      hasVideo: true,
    }),
    analyzeSilence: async () => {
      throw new Error("No silence analysis requested");
    },
    speechLevels: async () => null,
    transcript: async (comp, id) => {
      const clip = findClip(comp, id)?.clip;
      if (clip?.kind !== "media" || clip.mediaId !== mediaId)
        throw new Error("Unknown clip");
      return {
        clip,
        media: await buildMediaMap(),
        transcript: {
          version: 1,
          mediaId,
          language: null,
          source: "whisper-cpp",
          model: "takes.lyric_timing",
          modelKey: "takes.lyric_timing",
          requestedLanguage: "auto",
          sourceSize: file.size,
          sourceMtimeMs: file.mtimeMs,
          words:
            range && id !== clipId
              ? words.slice(range.fromIndex, range.toIndex + 1)
              : words,
        },
      };
    },
  };
  const clipId = "source";
  await applyVerbs([{ verb: "add_media", path: input, id: clipId }], ctx);
  let verb: CompositionVerb;
  let timeline = "main";
  switch (edit.operation) {
    case "video_export_interchange": {
      const xml = edit.format === "fcpxml" ? "edit.fcpxml" : "edit.xml";
      const cli = join(
        dirname(createRequire(import.meta.url).resolve("@makemyclip/editor")),
        "cli.js",
      );
      await applyVerbs(
        [{ verb: "caption_speech", clipId, style: "clean-box" }],
        ctx,
      );
      const exportFile = (file: string, format: string) =>
        promisify(execFile)(
          process.execPath,
          [cli, "timeline", "export", file, "--format", format],
          { windowsHide: true },
        );
      // XMEML writes its caption track to edit.srt. FCPXML embeds that track instead.
      await exportFile("edit.xml", "xmeml");
      if (edit.format === "fcpxml") {
        await exportFile(xml, "fcpxml");
        await unlink("edit.xml");
      }
      // The export has one media asset. Its companion file is named source.mp4.
      const document = await readFile(xml, "utf8");
      await writeFile(
        xml,
        edit.format === "fcpxml"
          ? document.replace(
              /(<media-rep\b[^>]*? src=")[^"]+"/gu,
              '$1source.mp4"',
            )
          : document.replace(
              /<pathurl>[^<]+<\/pathurl>/gu,
              "<pathurl>source.mp4</pathurl>",
            ),
      );
      return;
    }
    case "video_short": {
      if (!range) throw new Error("Invalid lyric range");
      timeline = "short";
      verb = {
        verb: "make_short",
        source: "main",
        aspect: "9:16",
        layout: edit.layout,
        targetLufs: -14,
        captions: !edit.style,
        ranges: [{ clipId, ...range }],
      };
      break;
    }
    case "video_captions":
      verb = { verb: "caption_speech", style: edit.style, clipId };
      break;
    case "video_reframe":
      verb = {
        verb: "reframe",
        aspect: edit.aspect,
        fit: edit.fit === "fill" ? "cover" : "blur",
      };
      break;
    case "video_target":
      verb = { verb: "set_target", target: edit.platform };
      break;
    case "video_loudness":
      verb = { verb: "set_loudness", targetLufs: edit.lufs };
      break;
    case "video_preset":
      verb = {
        verb: "apply_preset",
        preset: edit.preset,
        fromSec: edit.from_sec,
        toSec: edit.to_sec,
        text: edit.text,
        name: edit.name,
        role: edit.role,
        handle: edit.handle,
        cta: edit.cta,
      };
      break;
  }
  await applyVerbs([verb], ctx, timeline);
  if (edit.operation === "video_short") {
    if (edit.platform) {
      await applyVerbs(
        [
          { verb: "set_target", target: edit.platform },
          {
            verb: "reframe",
            aspect: "9:16",
            fit: edit.layout === "blur" ? "blur" : "cover",
          },
          { verb: "set_loudness", targetLufs: -14 },
        ],
        ctx,
        timeline,
      );
    }
    if (edit.style) {
      const comp = await readComposition(timeline);
      const picture = comp.tracks
        .flatMap((track) => track.clips)
        .find((clip) => clip.kind === "media");
      if (!picture) throw new Error("Missing short video");
      await applyVerbs(
        [{ verb: "caption_speech", clipId: picture.id, style: edit.style }],
        ctx,
        timeline,
      );
    }
  }
  const [result] = await exportTimelines([timeline], process.cwd());
  if (!result || "error" in result) throw new Error("Render failed");
}

run().catch((error: unknown) => {
  if (error instanceof Error && error.message.length <= 200)
    process.send?.(error.message);
  process.exitCode = 1;
});
