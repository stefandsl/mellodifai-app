import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readFile, stat, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  appendOp,
  applyVerbs,
  buildMediaMap,
  type CompositionVerb,
  compileTimeline,
  DEFAULT_VERB_TRACK,
  emptyComposition,
  findClip,
  ingest,
  readComposition,
  runPlan,
  type VerbContext,
  writeComposition,
} from "@makemyclip/editor";
import type { timelineState, VideoEdit } from "@mellodifai/shared";

import type { timedWords } from "./engine.js";

function targetWarning(message: string) {
  if (message.includes("TikTok takes uploads")) return "tiktokDuration";
  if (message.includes("a reel can be up to")) return "reelsDuration";
  if (message.includes("Instagram does not recommend")) return "reelsDiscovery";
  if (message.includes("as Shorts")) return "shortsDuration";
  if (message.includes("verified accounts")) return "youtubeVerified";
  if (
    message.includes("YouTube takes videos") ||
    message.includes("YouTube takes uploads")
  )
    return "youtubeDuration";
  if (message.includes("positioning settings")) return "targetCaptions";
  if (
    message.includes("asks for the recorded frame rate") ||
    /^At [\d.]+ fps, (clip "|export would drop the still image)/u.test(message)
  )
    return "targetFps";
  return "targetWarning";
}

function reportWarnings(messages: string[]) {
  for (const warning of messages)
    process.send?.({ warning: targetWarning(warning) });
}

export async function renderEdit() {
  const {
    input,
    edit,
    lines,
    range,
    timelineCuts,
  }: {
    timelineCuts?: ReturnType<typeof timelineState>;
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
  if (edit.operation !== "video_timeline")
    await applyVerbs([{ verb: "add_media", path: input, id: clipId }], ctx);
  let verb: CompositionVerb | undefined;
  let timeline = "main";
  switch (edit.operation) {
    case "video_timeline": {
      if (!timelineCuts) throw Error("Missing timeline");
      const { segments, style, short } = timelineCuts;
      if (
        !segments.length ||
        segments.some((s) => s.end > Math.ceil(ref.durationSec * 1000))
      )
        throw Error("Invalid source range");
      let offset = 0;
      const verbs: CompositionVerb[] = [];
      for (const [index, s] of segments.entries()) {
        const id = "segment-" + index;
        verbs.push({
          verb: "add_media",
          path: input,
          id,
          startSec: offset / 1000,
          sourceInSec: s.start / 1000,
          sourceOutSec: Math.min(ref.durationSec, s.end / 1000),
        });
        if (
          style &&
          words.some(
            (w) => w.startSec < s.end / 1000 && w.endSec > s.start / 1000,
          )
        )
          verbs.push({ verb: "caption_speech", clipId: id, style });
        offset += s.end - s.start;
      }
      if (short)
        verbs.push(
          { verb: "set_target", target: short.platform },
          {
            verb: "reframe",
            aspect: "9:16",
            fit: short.layout === "blur" ? "blur" : "cover",
          },
          { verb: "set_loudness", targetLufs: -14 },
        );
      reportWarnings((await applyVerbs(verbs, ctx)).warnings);
      break;
    }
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
  if (verb) {
    const applied = await applyVerbs([verb], ctx, timeline);
    if (verb.verb === "set_target") reportWarnings(applied.warnings);
  }
  if (edit.operation === "video_short") {
    if (edit.platform) {
      const target = await applyVerbs(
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
      reportWarnings(target.warnings);
    }
    if (edit.style && edit.style !== "none") {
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
  const comp = await readComposition(timeline);
  const plan = compileTimeline(comp, {
    media: await buildMediaMap(),
    dir: process.cwd(),
    output: join(process.cwd(), timeline + ".mp4"),
  });
  // Each FFmpeg pass writes its encoded timestamp. Sample the active pass,
  // including its final sample for renders shorter than the polling interval.
  const reports = plan.steps.map((step, i) => {
    const path = join(process.cwd(), `progress-${i}.txt`);
    step.args.unshift("-progress", path);
    return path;
  });
  let last = 10;
  function report() {
    for (let i = reports.length - 1; i >= 0; i--) {
      const file = reports[i]!;
      if (!existsSync(file)) continue;
      const matches = [
        ...readFileSync(file, "utf8").matchAll(/^out_time_us=(\d+)/gm),
      ];
      const time = matches.at(-1)?.[1];
      if (!time) continue;
      const fraction = Math.min(1, Number(time) / 1e6 / plan.durationSec);
      const value = 10 + Math.floor((72 * (i + fraction)) / reports.length);
      if (value > last) {
        last = value;
        process.send?.({ progress: value });
      }
      break;
    }
  }
  const timer = setInterval(report, 500);
  try {
    await runPlan(plan);
    report();
  } finally {
    clearInterval(timer);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  renderEdit().catch((error: unknown) => {
    if (error instanceof Error && error.message.length <= 200)
      process.send?.(error.message);
    process.exitCode = 1;
  });
