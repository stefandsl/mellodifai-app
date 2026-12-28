import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { type TimelineOp, videoEffects } from "@mellodifai/shared";
import {
  editDownload,
  previewMetadata,
  previewSource,
  sourceFingerprint,
} from "@mellodifai/shared/edit-download";
import { mediaTool } from "@mellodifai/shared/media-tools";
import { beforeAll, expect, it, vi } from "vitest";
import { authorizeStage } from "../src/authorization.js";
import { InMemoryDb } from "../src/db.js";
import { killTree } from "../src/engine.js";
import type { StageContext } from "../src/loop.js";
import { workerTempDir } from "../src/runtime.js";
import { videoEdit } from "../src/stages/video-edit.js";
import {
  editorEnvironment,
  editVideo,
  timedWords,
} from "../src/video-edit/engine.js";
import { sweepEditWorkspaces } from "../src/video-edit/sweep.js";

vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:child_process")>();
  return { ...original, spawn: vi.fn(original.spawn) };
});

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

it("accepts a desktop workspace on the system drive", async () => {
  if (process.platform === "win32") {
    await expect(
      editVideo(
        "C:/",
        join("C:/", randomUUID()),
        reframe,
        null,
        new AbortController().signal,
      ),
    ).rejects.toThrow("source video is missing");
  }
  expect(
    editorEnvironment("C:/Users/test/AppData/Local/MellodifAI", {
      MDF_FFMPEG: process.execPath,
    }).MAKEMYCLIP_WORKSPACE,
  ).toBe("C:/Users/test/AppData/Local/MellodifAI");
});

it("passes exactly the editor environment allowlist", () => {
  const root = workerTempDir();
  const env = editorEnvironment(root, {
    MDF_FFMPEG: process.execPath,
    TEMP: "C:/tmp",
  });
  expect(env).toStrictEqual({
    PATH: undefined,
    SystemRoot: undefined,
    MAKEMYCLIP_FALLBACK_FONT: undefined,
    MAKEMYCLIP_WORKSPACE: root,
    TEMP: root,
    TMP: root,
    TMPDIR: root,
    MAKEMYCLIP_FFMPEG_PATH: process.execPath,
  });
});

vi.mock("../src/engine.js", { spy: true });
vi.mock("node:fs/promises", { spy: true });
vi.mock("../src/video-edit/engine.js", { spy: true });

const dimensions = (file: string) =>
  execFileSync(
    mediaTool("ffprobe"),
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      file,
    ],
    { encoding: "utf8" },
  ).trim();
let sourceClip: Buffer;
let fullSizeClip: Buffer;
beforeAll(() =>
  withFolder(async (root) => {
    const source = join(root, "fixture.mp4");
    async function fixture(size: string) {
      execFileSync(mediaTool("ffmpeg"), [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        `color=size=${size}:duration=1`,
        "-c:v",
        "libx264",
        source,
      ]);
      return readFile(source);
    }
    sourceClip = await fixture("96x64");
    fullSizeClip = await fixture("1280x720");
  }),
);

it("serves seekable full-quality preview bytes only inside this song", () =>
  withFolder(async (root) => {
    const song = join(root, "song");
    await mkdir(song);
    const video = join(song, "master.mp4");
    await writeFile(video, sourceClip);
    expect(
      await (await previewSource(root, song, video, null, true)).json(),
    ).toEqual({ duration: 1000 });
    for (const [range, start, end] of [
      ["bytes=0-31", 0, 32],
      ["bytes=-24", sourceClip.length - 24, sourceClip.length],
    ] as const) {
      const result = await previewSource(root, song, video, range);
      expect(result.status).toBe(206);
      expect(Buffer.from(await result.arrayBuffer())).toEqual(
        sourceClip.subarray(start, end),
      );
    }
    expect((await previewSource(root, song, video, "bytes=9-1")).status).toBe(
      416,
    );
    const sibling = join(root, "sibling");
    await mkdir(sibling);
    const wrongType = join(song, "master.mov");
    await writeFile(wrongType, sourceClip);
    for (const [base, path] of [
      [sibling, video],
      [root, wrongType],
    ] as const) {
      const response = await previewSource(base, song, path, null);
      await response.arrayBuffer();
      expect(response.status).toBe(404);
    }
    const outside = join(root, "outside.mp4");
    await writeFile(outside, sourceClip);
    expect((await previewSource(root, song, outside, null)).status).toBe(404);
  }));
it.each(["untouched", "trimmed", "past end"])(
  "exports against the measured audio/video end: %s",
  (scenario) =>
    withFolder(async (root) => {
      const song = join(root, "song");
      await mkdir(song);
      const source = join(song, "source.mp4");
      execFileSync(mediaTool("ffmpeg"), [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=size=96x64:duration=3",
        "-f",
        "lavfi",
        "-i",
        "sine=sample_rate=44100:duration=3.301",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        source,
      ]);
      const { duration, fingerprint } = await previewMetadata(
        root,
        song,
        source,
      );
      expect(duration).toBe(3301);
      const operations: TimelineOp[] =
        scenario === "trimmed"
          ? [{ type: "trim", index: 0, start: 0, end: 2700 }]
          : [];
      const result = editVideo(
        song,
        source,
        {
          operation: "video_timeline",
          version_id: randomUUID(),
          history: {
            duration: scenario === "past end" ? duration + 1 : duration,
            fingerprint,
            operations,
            cursor: operations.length,
          },
        },
        null,
        new AbortController().signal,
      );
      if (scenario === "past end")
        await expect(result).rejects.toThrow("Invalid source range");
      else expect(dimensions((await result).path)).toBe("96,64");
    }),
);

it("recognizes the same render across filesystem copies and detects changed head bytes", () =>
  withFolder(async (root) => {
    const source = join(root, "source.mp4");
    const replica = join(root, "replica.mp4");
    for (const file of [source, replica]) {
      await writeFile(file, sourceClip);
      await utimes(file, 1, 1);
    }
    const original = await sourceFingerprint(source);
    expect(await sourceFingerprint(replica)).toBe(original);
    const changed = Buffer.from(sourceClip);
    changed[0] = 255;
    await writeFile(replica, changed);
    await utimes(replica, 1, 1);
    expect(await sourceFingerprint(replica)).not.toBe(original);
  }));

it("renders the surviving source ranges and timed captions through the edit engine", () =>
  withFolder(async (root) => {
    const source = join(root, "source.mp4");
    await writeFile(source, sourceClip);
    const fingerprint = await sourceFingerprint(source);
    const result = await editVideo(
      root,
      source,
      {
        operation: "video_timeline",
        version_id: randomUUID(),
        history: {
          duration: 1000,
          fingerprint,
          cursor: 4,
          operations: [
            { type: "split", index: 0, at: 400 },
            { type: "trim", index: 0, start: 0, end: 160 },
            { type: "trim", index: 1, start: 600, end: 960 },
            { type: "captions", style: "word-box" },
          ],
        },
      },
      {
        source: "timing",
        lines: [
          { text: "First", start: 0, end: 0.14 },
          { text: "Last", start: 0.68, end: 0.94 },
        ],
      },
      new AbortController().signal,
    );
    const duration = Number(
      execFileSync(
        mediaTool("ffprobe"),
        [
          "-v",
          "error",
          "-show_entries",
          "format=duration",
          "-of",
          "csv=p=0",
          result.path,
        ],
        { encoding: "utf8" },
      ),
    );
    expect(duration).toBeGreaterThan(0.47);
    expect(duration).toBeLessThan(0.59);
    // The fixture is solid black. Both retained words must produce visible pixels.
    for (const second of ["0.08", "0.32"]) {
      const pixels = execFileSync(mediaTool("ffmpeg"), [
        "-v",
        "error",
        "-ss",
        second,
        "-i",
        result.path,
        "-frames:v",
        "1",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
        "pipe:1",
      ]);
      expect(pixels.some((v) => v > 100)).toBe(true);
    }
    await expect(
      editVideo(
        root,
        source,
        {
          operation: "video_timeline",
          version_id: randomUUID(),
          history: { fingerprint, duration: 1200, cursor: 0, operations: [] },
        },
        null,
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    await writeFile(source, sourceClip);
    await utimes(source, 1, 1);
    await expect(
      editVideo(
        root,
        source,
        {
          operation: "video_timeline",
          version_id: randomUUID(),
          history: {
            duration: 1000,
            fingerprint,
            cursor: 0,
            operations: [],
          },
        },
        null,
        new AbortController().signal,
      ),
    ).rejects.toThrow("Source render changed");
  }));
it.each<TimelineOp>([
  ...videoEffects.video_preset.shape.preset.options.map((preset) => ({
    type: "preset" as const,
    preset,
    from_sec: 0,
    to_sec: 1,
    text: preset.startsWith("hook-") ? "Hook" : undefined,
    name: preset === "end-card" || preset === "name-tag" ? "Singer" : undefined,
  })),
  { type: "target", platform: "youtube" },
  { type: "reframe", aspect: "1:1", fit: "fill" },
  { type: "loudness", lufs: -18 },
])("renders timeline effect %j", (op) =>
  withFolder(async (root) => {
    const source = join(root, "source.mp4");
    await writeFile(source, fullSizeClip);
    const result = await editVideo(
      root,
      source,
      {
        operation: "video_timeline",
        version_id: randomUUID(),
        history: {
          fingerprint: await sourceFingerprint(source),
          duration: 1000,
          operations: [op],
          cursor: 1,
        },
      },
      null,
      new AbortController().signal,
    );
    expect(dimensions(result.path)).toMatch(/^\d+,\d+$/u);
  }),
);
it("renders a styled vertical Short from the chosen lyric line", () =>
  withFolder(async (root) => {
    const source = join(root, "source.mp4");
    await writeFile(source, sourceClip);
    const result = await editVideo(
      root,
      source,
      {
        operation: "video_short",
        version_id: randomUUID(),
        first_line: 2,
        last_line: 2,
        platform: "reels",
        layout: "blur",
        style: "word-highlight",
      },
      {
        source: "timing",
        lines: [
          { text: "First line", start: 0, end: 0.3 },
          { text: "Second line", start: 0.4, end: 0.95 },
        ],
      },
      new AbortController().signal,
    );
    const probe = JSON.parse(
      execFileSync(
        mediaTool("ffprobe"),
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height,duration",
          "-of",
          "json",
          result.path,
        ],
        { encoding: "utf8" },
      ),
    ).streams[0];
    expect(probe.width / probe.height).toBe(9 / 16);
    // The engine keeps a short lead-in before the first selected word.
    expect(Number(probe.duration)).toBeCloseTo(0.73, 1);
  }));
it.each([
  "fcpxml",
  "xmeml",
  "mp4",
  "large mp4",
  "large mp4 upload error",
  "lost patch response",
  "late patch response",
  "cancel upload",
  "upload failure",
  "local cleanup failure",
  "storage cleanup failure",
])("processes a prior edit as %s", async (format) => {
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
      { id: render_id, kind: "edit", path: source, version_id, owner_id },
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
    const upload = vi.fn(
      async (_key: string, _file: string, _type: string) => {},
    );
    const remove = vi.fn();
    const controller = new AbortController();
    const largeMp4 = format.startsWith("large mp4");
    const uploadFailure = format.endsWith("failure");
    const mp4 =
      format === "mp4" ||
      largeMp4 ||
      uploadFailure ||
      format.endsWith("patch response");
    const ctx = {
      db,
      job: {
        id: randomUUID(),
        status: "running",
        edit_attempt: randomUUID(),
        owner_id,
        payload: {
          operation: mp4 ? "video_reframe" : "video_export_interchange",
          params: mp4
            ? { aspect: "9:16", fit: "fill" }
            : { format: format === "cancel upload" ? "xmeml" : format },
          render_id,
          edit_render_id,
          take_id,
        },
      },
      version: { id: version_id, lang: "en" },
      project: { id: randomUUID() },
      ws: { root },
      progress: vi.fn(),
      signal: controller.signal,
      storage: { upload, remove },
    } as unknown as StageContext;
    db.jobs.push(ctx.job);
    await expect(
      videoEdit({ ...ctx, job: { ...ctx.job, owner_id: randomUUID() } }),
    ).rejects.toThrow("does not belong to this song");
    expect(upload).not.toHaveBeenCalled();
    if (format === "fcpxml") {
      const padding = Buffer.alloc(16 * 1024 * 1024);
      padding.writeUInt32BE(padding.length);
      padding.write("free", 4);
      await writeFile(source, Buffer.concat([fullSizeClip, padding]));
      db.renders[0]!.preview_path = "previews/master-480p.mp4";
    } else await writeFile(source, sourceClip);
    if (uploadFailure || format.endsWith("patch response")) {
      vi.mocked(editVideo).mockImplementationOnce(async () => {
        const workspace = await mkdtemp(join(root, "video-edit-"));
        const path = join(workspace, "main.mp4");
        await writeFile(path, sourceClip);
        return { workspace, path, subtitles: undefined, warnings: [] };
      });
    }
    if (format.endsWith("patch response")) {
      const getRender = db.getRenderById.bind(db);
      vi.spyOn(db, "getRenderById").mockImplementation(async (id) =>
        structuredClone(await getRender(id)),
      );
      const save = db.saveVideoEdit.bind(db);
      const lost = new Error("render response lost");
      let commit = async () => false;
      vi.spyOn(db, "saveVideoEdit").mockImplementationOnce(
        async (job, id, patch) => {
          commit = () => save(job, id, patch);
          if (format === "lost patch response") await commit();
          throw lost;
        },
      );
      await expect(videoEdit(ctx)).rejects.toBe(lost);
      if (format === "late patch response") {
        expect(await commit()).toBe(false);
        expect((await db.getRenderById(edit_render_id))?.path).toBeUndefined();
        expect(await readdir(root)).toEqual(["source.mp4"]);
        expect(remove).toHaveBeenCalledWith([upload.mock.calls[0]![0]]);
        return;
      }
      const saved = await db.getRenderById(edit_render_id);
      expect(await readFile(saved!.path!)).toEqual(sourceClip);
      expect(upload).toHaveBeenCalledWith(
        saved!.preview_path,
        saved!.path,
        "video/mp4",
      );
      expect(remove).not.toHaveBeenCalled();
      return;
    }
    if (format === "cancel upload") {
      upload
        .mockImplementationOnce(async () => {})
        .mockImplementationOnce(async () => controller.abort());
      await expect(videoEdit(ctx)).rejects.toThrow();
      expect(upload).toHaveBeenCalledTimes(2);
      expect(remove).toHaveBeenCalledWith(
        upload.mock.calls.map(([key]) => key),
      );
      expect(db.renders[1]?.path).toBeUndefined();
      expect(await readdir(root)).toEqual(["source.mp4"]);
      return;
    }
    if (uploadFailure) {
      const failure = new Error("storage failure");
      upload.mockImplementationOnce(async () => {
        if (format === "local cleanup failure")
          vi.mocked(rm).mockRejectedValueOnce(new Error("folder locked"));
        if (format === "storage cleanup failure")
          remove.mockRejectedValueOnce(new Error("storage unavailable"));
        throw failure;
      });
      await expect(videoEdit(ctx)).rejects.toBe(failure);
      expect(remove).toHaveBeenCalledWith(
        upload.mock.calls.map(([key]) => key),
      );
      const workspace = dirname(upload.mock.calls[0]![1]);
      expect(rm).toHaveBeenCalledWith(workspace, {
        recursive: true,
        force: true,
      });
      if (format !== "local cleanup failure")
        expect(await readdir(root)).toEqual(["source.mp4"]);
      return;
    }
    if (largeMp4 || format === "fcpxml") {
      ctx.ws.renderDir = root;
      ctx.version.owner_id = owner_id;
      ctx.engine = {
        run: async (_tool: string, args: string[]) => {
          execFileSync(mediaTool("ffmpeg"), ["-v", "error", ...args]);
          return { code: 0 };
        },
        withWorkspace: (_dir: string, log: (s: string) => Promise<void>) => ({
          run: async (_tool: string, args: string[]) => {
            await log(
              execFileSync(mediaTool("ffprobe"), args, { encoding: "utf8" }),
            );
            return { code: 0 };
          },
        }),
      } as unknown as StageContext["engine"];
      upload.mockImplementationOnce(async (_key, file) => {
        expect(dimensions(file)).toMatch(/,480$/u);
      });
    }
    if (largeMp4) {
      vi.mocked(editVideo).mockImplementationOnce(async () => {
        const workspace = await mkdtemp(join(root, "video-edit-"));
        const path = join(workspace, "main.mp4");
        execFileSync(mediaTool("ffmpeg"), [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=size=1280x720:duration=1",
          "-c:v",
          "libx264",
          "-moov_size",
          String(16 * 1024 * 1024),
          path,
        ]);
        return { workspace, path, subtitles: undefined, warnings: [] };
      });
      if (format === "large mp4 upload error") {
        const failure = new Error("preview upload failed");
        upload.mockReset().mockImplementationOnce(async () => {
          vi.mocked(rm).mockRejectedValueOnce(new Error("cleanup failed"));
          throw failure;
        });
        await expect(videoEdit(ctx)).rejects.toBe(failure);
        expect(remove).toHaveBeenCalledWith(
          upload.mock.calls.map(([key]) => key),
        );
        return;
      }
      const { edit } = await videoEdit(ctx);
      expect(edit!.preview_path).toContain("-preview.mp4");
      const preview = join(root, `edit-${edit_render_id}-preview.mp4`);
      const id = /^edit-files\/(.+)$/u.exec(edit!.download_path)?.[1];
      expect(id).toBe(edit_render_id);
      const render = await db.getRenderById(id!);
      const response = await editDownload(root, render!.path!, false);
      const saved = join(root, "download.mp4");
      const bytes = Buffer.from(await response.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(15 * 1024 * 1024);
      await writeFile(saved, bytes);
      await expect(stat(upload.mock.calls[0]![1])).rejects.toMatchObject({
        code: "ENOENT",
      });
      await expect(stat(preview)).rejects.toMatchObject({ code: "ENOENT" });
      expect(dimensions(saved)).toBe("1280,720");
      expect(dimensions(saved)).toBe(dimensions(render!.path!));
      expect(bytes.equals(await readFile(render!.path!))).toBe(true);
      return;
    }
    const result = await videoEdit(ctx);
    const edited = (await db.getRenderById(edit_render_id))!;
    expect(edited.edit_has_history).toBe(true);
    expect(basename(dirname(edited.path!))).toBe(
      "video-edit-" + ctx.job.edit_attempt!.replaceAll("-", ""),
    );
    const prefix = `previews/${owner_id}/${ctx.project.id}/en/${edit_render_id}/${basename(dirname(edited.path!))}/`;
    const filename =
      format === "mp4"
        ? "main.mp4"
        : format === "fcpxml"
          ? "edit.fcpxml"
          : "edit.xml";
    expect((await readdir(dirname(edited.path!))).sort()).toEqual(
      (format === "mp4"
        ? [filename, "source.mp4"]
        : [filename, "source.mp4", "edit.srt"]
      )
        .concat(["composition.json", "composition-ops.json", "media-id.json"])
        .sort(),
    );
    expect(result.edit).toEqual({
      render_id: edit_render_id,
      download_path: `edit-files/${edit_render_id}`,
      warnings: [],
      preview_path:
        format === "fcpxml"
          ? prefix + `edit-${edit_render_id}-preview.mp4`
          : prefix + (format === "mp4" ? filename : "source.mp4"),
      subtitle_path: format === "mp4" ? null : prefix + "edit.srt",
      interchange_path: format === "mp4" ? null : prefix + filename,
    });
    if (format === "mp4") {
      expect(
        vi
          .mocked(ctx.progress)
          .mock.calls.some(([value]) => value > 10 && value < 85),
      ).toBe(true);
      const probe = JSON.parse(
        execFileSync(
          mediaTool("ffprobe"),
          [
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "json",
            edited.path!,
          ],
          { encoding: "utf8" },
        ),
      );
      const { width, height } = probe.streams[0];
      expect(width / height).toBeCloseTo(9 / 16, 2);
    } else {
      const xml = await readFile(edited.path!, "utf8");
      expect(xml).toContain(
        format === "fcpxml"
          ? 'src="source.mp4"'
          : "<pathurl>source.mp4</pathurl>",
      );
      expect(xml).not.toContain("file://");
      expect(
        (await readFile(join(edited.path!, "..", "source.mp4"))).equals(
          await readFile(source),
        ),
      ).toBe(true);
      expect(
        await readFile(join(edited.path!, "..", "edit.srt"), "utf8"),
      ).toMatch(/Hello[\s\S]*world/i);
      if (format === "fcpxml") {
        const id = /^edit-files\/(.+)$/u.exec(result.edit!.download_path)?.[1];
        expect(id).toBe(edit_render_id);
        const render = await db.getRenderById(id!);
        const response = await editDownload(
          root,
          render!.path!,
          !!render!.interchange_path,
        );
        const bytes = Buffer.from(await response.arrayBuffer());
        expect(bytes.length).toBeGreaterThan(15 * 1024 * 1024);
        const saved = join(root, "download.mp4");
        await writeFile(saved, bytes);

        expect(dimensions(saved)).toBe("1280,720");
        expect(bytes.equals(await readFile(source))).toBe(true);
        expect(upload.mock.calls[0]![0]).toBe(
          prefix + `edit-${edit_render_id}-preview.mp4`,
        );
        await writeFile(source, "replaced master");
        expect(
          (await readFile(join(dirname(edited.path!), "source.mp4"))).equals(
            bytes,
          ),
        ).toBe(true);
      } else
        expect(upload).toHaveBeenCalledWith(
          prefix + "source.mp4",
          join(dirname(edited.path!), "source.mp4"),
          "video/mp4",
        );
    }
    expect(db.renders[0]?.path).toBe(source);
    expect(await videoEdit(ctx)).toEqual(result);
    expect(upload).toHaveBeenCalledTimes(format === "mp4" ? 1 : 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function withFolder(test: (root: string) => Promise<void>) {
  const base = workerTempDir();
  await mkdir(base, { recursive: true });
  const folder = await mkdtemp(join(base, "edit-guard-"));
  try {
    await test(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
const reframe = {
  operation: "video_reframe",
  version_id: randomUUID(),
  aspect: "9:16",
  fit: "fill",
} as const;
it("rejects downloads outside the edit folder, traversal, junctions and unexpected names", () =>
  withFolder(async (root) => {
    const song = join(root, "song");
    const external = join(root, "video-edit-outside");
    const edit = join(song, "video-edit-valid");
    const plain = join(song, "render");
    for (const dir of [edit, plain, external]) {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "main.mp4"), "movie");
    }
    await writeFile(join(edit, "other.mp4"), "other");
    await symlink(
      external,
      join(song, "video-edit-linked"),
      process.platform === "win32" ? "junction" : "dir",
    );
    for (const file of [
      join(external, "main.mp4"),
      edit + "/../video-edit-valid/main.mp4",
      join(song, "video-edit-linked", "main.mp4"),
      join(plain, "main.mp4"),
      join(edit, "other.mp4"),
    ]) {
      const response = await editDownload(song, file, false);
      await response.body?.cancel();
      expect(response.status, file).toBe(404);
    }
  }));
it("rejects a Short range beyond the timed lyrics", () =>
  withFolder(async (root) => {
    const source = join(root, "source.mp4");
    await writeFile(source, sourceClip);
    await expect(
      editVideo(
        root,
        source,
        {
          operation: "video_short",
          version_id: randomUUID(),
          first_line: 1,
          last_line: 2,
        },
        { source: "timing", lines: [{ text: "only line", start: 0, end: 1 }] },
        new AbortController().signal,
      ),
    ).rejects.toThrow("Choose a range within");
  }));
it("rejects a resolved source outside the worker workspace", () =>
  withFolder(async (folder) => {
    const root = join(folder, "song");
    await mkdir(root);
    await writeFile(join(folder, "outside.mp4"), "");
    await expect(
      editVideo(
        root,
        join(root, "..", "outside.mp4"),
        reframe,
        null,
        new AbortController().signal,
      ),
    ).rejects.toThrow("must belong");
  }));
it("rejects a link inside the song that resolves outside it", () =>
  withFolder(async (folder) => {
    const song = join(folder, "song");
    const external = join(folder, "external");
    await mkdir(song);
    await mkdir(external);
    await writeFile(join(external, "source.mp4"), sourceClip);
    let linked = join(song, "link.mp4");
    try {
      await symlink(join(external, "source.mp4"), linked, "file");
    } catch (error) {
      if (
        process.platform !== "win32" ||
        (error as NodeJS.ErrnoException).code !== "EPERM"
      )
        throw error;
      // Exercise the same realpath boundary on Windows without file-symlink privilege.
      await symlink(external, join(song, "link"), "junction");
      linked = join(song, "link", "source.mp4");
    }
    await expect(
      editVideo(song, linked, reframe, null, new AbortController().signal),
    ).rejects.toThrow("must belong");
  }));

it("returns the editor validation message for an incomplete preset", () =>
  withFolder(async (root) => {
    const source = join(root, "fixture.mp4");
    await writeFile(source, sourceClip);
    await expect(
      editVideo(
        root,
        source,
        {
          operation: "video_preset",
          version_id: reframe.version_id,
          preset: "end-card",
          from_sec: 0,
          to_sec: 1,
        },
        null,
        new AbortController().signal,
      ),
    ).rejects.toThrow(/^An end-card needs a name to show\.$/);
  }));

it("keeps private child diagnostics out of the agent error", () =>
  withFolder(async (root) => {
    const source = join(root, "fixture.mp4");
    await writeFile(source, sourceClip);
    vi.mocked(spawn).mockImplementationOnce(() => {
      const child = new EventEmitter();
      setImmediate(() => {
        child.emit("message", "An end-card needs a name to show. " + source);
        child.emit("close", 1);
      });
      return child as ReturnType<typeof spawn>;
    });
    await expect(
      editVideo(root, source, reframe, null, new AbortController().signal),
    ).rejects.toThrow(
      /^The edit could not be completed\. Check the source video, lyric timings and edit settings\.$/,
    );
  }));

it("spawns with exactly the editor environment and cleans up on failure", () =>
  withFolder(async (root) => {
    const source = join(root, "invalid.mp4");
    await writeFile(source, "invalid video");
    await expect(
      editVideo(root, source, reframe, null, new AbortController().signal),
    ).rejects.toThrow("could not be completed");
    const options = vi.mocked(spawn).mock.lastCall?.[2];
    // Compare strictly without exposing the process environment in a failing diff.
    expect(
      isDeepStrictEqual(options?.env, editorEnvironment(String(options?.cwd))),
    ).toBe(true);
    expect(await readdir(root)).toEqual(["invalid.mp4"]);
  }));
it.each([true, false])(
  "authorizes UUID preset text while checking render ownership (owned=%s)",
  async (owned) => {
    const db = new InMemoryDb();
    const version_id = randomUUID(),
      owner_id = randomUUID(),
      render_id = randomUUID(),
      project_id = randomUUID();
    db.renders.push({
      id: render_id,
      version_id,
      owner_id: owned ? owner_id : randomUUID(),
      kind: "master",
    });
    const authorization = authorizeStage(
      db,
      {
        id: randomUUID(),
        owner_id,
        status: "running",
        idempotency_key: "edit",
        stage: "video_edit",
        version_id,
        payload: {
          render_id,
          operation: "video_preset",
          params: { text: randomUUID() },
        },
      },
      {
        id: version_id,
        lang: "en",
        status: "video_review",
        project_id,
        owner_id,
      },
      { id: project_id, owner_id, topic: "fixture", theme: "fixture" },
    );
    if (owned) await expect(authorization).resolves.toBeUndefined();
    else await expect(authorization).rejects.toThrow("Unauthorized render");
  },
);

it("defers workspace cleanup until termination finishes after child close", () =>
  withFolder(async (root) => {
    const source = join(root, "source.mp4");
    await writeFile(source, sourceClip);
    const child = new EventEmitter();
    let announce!: () => void;
    const spawned = new Promise<void>((resolve) => {
      announce = resolve;
    });
    let finish!: () => void;
    const termination = new Promise<void>((resolve) => {
      finish = resolve;
    });
    vi.mocked(killTree).mockReturnValueOnce(termination);
    vi.mocked(spawn).mockImplementationOnce(() => {
      announce();
      return child as ReturnType<typeof spawn>;
    });
    const controller = new AbortController();
    const running = editVideo(root, source, reframe, null, controller.signal);
    await spawned;
    controller.abort();
    vi.mocked(rm).mockClear();
    child.emit("close", 1);
    // Drain the close handler while the independent killTree promise is still pending.
    const rejected = expect(running).rejects.toThrow("cancelled");
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(rm).not.toHaveBeenCalled();
    } finally {
      finish();
      await rejected;
    }
  }));

if (process.platform === "win32") {
  it("finishes a listed process tree even when the child already exited before Kill", () => {
    const script = fileURLToPath(
      new URL("../src/kill-process-tree.ps1", import.meta.url),
    );
    execFileSync(
      join(
        process.env.SystemRoot!,
        "System32/WindowsPowerShell/v1.0/powershell.exe",
      ),
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$ErrorActionPreference = 'Stop'
      . $env:EDIT_KILL_SCRIPT
      $start = New-Object Diagnostics.ProcessStartInfo
      $start.FileName = $env:EDIT_TEST_NODE
      $start.Arguments = '-e "process.exit(0)"'
      $start.UseShellExecute = $false
      $start.CreateNoWindow = $true
      $child = [Diagnostics.Process]::Start($start)
      try {
        $null = $child.Handle
        $child.WaitForExit()
        [RenderProcesses]::Stop($child, [datetime]::MinValue)
      } finally { $child.Dispose() }`,
      ],
      {
        windowsHide: true,
        env: {
          ...process.env,
          EDIT_KILL_SCRIPT: script,
          EDIT_TEST_NODE: process.execPath,
        },
      },
    );
  });
}

it.each(["cancel", "deadline"])(
  "waits for the child tree and cleans the workspace on %s",
  (reason) =>
    withFolder(async (root) => {
      const real =
        await vi.importActual<typeof import("node:child_process")>(
          "node:child_process",
        );
      let announce!: (pid: number) => void;
      const ready = new Promise<number>((resolve) => {
        announce = resolve;
      });
      const controller = new AbortController();
      const clock = new AbortController();
      const deadline = vi
        .spyOn(AbortSignal, "timeout")
        .mockReturnValue(clock.signal);
      let parent: number | undefined;
      let descendant: number | undefined;
      // Model a stock Windows PATH without PowerShell 7.
      const stockPath =
        process.platform === "win32"
          ? dirname(process.execPath) +
            ";" +
            join(process.env.SystemRoot!, "System32")
          : undefined;
      vi.mocked(spawn).mockImplementationOnce((_command, _args, options) => {
        const child = real.spawn(
          process.execPath,
          [
            "-e",
            `
      const worker = require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{stdio:'ignore',detached:process.platform==='win32'});
      worker.once('spawn',()=>process.send(worker.pid));
    `,
          ],
          { ...options, stdio: ["ignore", "ignore", "ignore", "ipc"] },
        );
        parent = child.pid;
        child.once("message", (pid) => announce(Number(pid)));
        return child;
      });
      const source = join(root, "source.mp4");
      await writeFile(source, "fixture");
      try {
        const running = editVideo(
          root,
          source,
          reframe,
          null,
          controller.signal,
        );
        descendant = await Promise.race([
          ready,
          running.then(() => {
            throw new Error("Editor ended before spawning its child");
          }),
        ]);
        expect(() => process.kill(descendant!, 0)).not.toThrow();
        if (stockPath) vi.stubEnv("PATH", stockPath);
        (reason === "cancel" ? controller : clock).abort();
        await expect(running).rejects.toThrow(
          reason === "cancel" ? "cancelled" : "could not be completed",
        );
        expect(deadline).toHaveBeenCalledWith(15 * 60_000);
        for (const pid of [parent!, descendant])
          expect(() => process.kill(pid, 0)).toThrow();
        expect(await readdir(root)).toEqual(["source.mp4"]);
      } finally {
        if (stockPath) vi.unstubAllEnvs();
        deadline.mockRestore();
        for (const pid of [descendant, parent])
          if (pid) {
            try {
              process.kill(pid, "SIGKILL");
            } catch {
              /* Already terminated. */
            }
          }
      }
    }),
);

it.each(["edit_no_undo", "edit_no_redo"])(
  "passes the child diagnostic %s to the job",
  (code) =>
    withFolder(async (root) => {
      const source = join(root, "source.mp4");
      await writeFile(source, sourceClip);
      vi.mocked(spawn).mockImplementationOnce(() => {
        const child = new EventEmitter();
        setImmediate(() => {
          child.emit("message", code);
          child.emit("close", 1);
        });
        return child as ReturnType<typeof spawn>;
      });
      await expect(
        editVideo(root, source, reframe, null, new AbortController().signal),
      ).rejects.toThrow(code);
    }),
);
it("removes only stale unreferenced edit folders at startup", () =>
  withFolder(async (root) => {
    const song = join(root, randomUUID(), "en");
    const names = [
      "video-edit-123abc",
      "video-edit-456abc",
      "video-edit-789abc",
      "render",
      "video-edit-" + "a".repeat(32),
    ];
    const old = new Date(Date.now() - 2 * 86400000);
    for (const name of names) {
      const dir = join(song, name);
      await mkdir(dir, { recursive: true });
      if (name.endsWith("abc") && name !== "video-edit-789abc")
        await utimes(dir, old, old);
    }
    await sweepEditWorkspaces(
      root,
      async (_project, _lang, dir) => dir.endsWith("456abc"),
      new Set([names[4]!]),
    );
    expect((await readdir(song)).sort()).toEqual(names.slice(1, 4).sort());
  }));

it("refuses a UUID hidden under a non-ID key on other stages", async () => {
  const owner_id = randomUUID(),
    version_id = randomUUID(),
    project_id = randomUUID();
  await expect(
    authorizeStage(
      new InMemoryDb(),
      {
        id: randomUUID(),
        owner_id,
        version_id,
        stage: "render_master",
        status: "running",
        idempotency_key: "render",
        payload: { nested: [{ text: randomUUID() }] },
      },
      { id: version_id, owner_id, project_id, lang: "en", status: "producing" },
      { id: project_id, owner_id, topic: "test", theme: "test" },
    ),
  ).rejects.toThrow("Unauthorized payload id");
});

it.each(["render", "history"])(
  "uses independent copies of stored edit history for %s",
  (scenario) =>
    withFolder(async (root) => {
      const source = join(root, "original.mp4");
      await writeFile(source, fullSizeClip);
      const signal = new AbortController().signal;
      const original = await editVideo(root, source, reframe, null, signal);
      await writeFile(source, "replaced");
      const follow = (
        operation: "video_render" | "video_check" | "video_undo" | "video_redo",
        path: string,
      ) =>
        editVideo(
          root,
          path,
          {
            operation,
            version_id: reframe.version_id,
            source_render_id: randomUUID(),
          },
          null,
          signal,
        );
      const initial = await readFile(
        join(original.workspace, "composition-ops.json"),
      );
      if (scenario === "render") {
        const rendered = await follow("video_render", original.path);
        expect(dimensions(rendered.path)).toBe(dimensions(original.path));
        const checked = await follow("video_check", rendered.path);
        expect(checked.warnings).toEqual([]);
      } else {
        const undone = await follow("video_undo", original.path);
        expect(dimensions(undone.path)).toBe("1280,720");
        const redone = await follow("video_redo", undone.path);
        expect(dimensions(redone.path)).toBe(dimensions(original.path));
      }
      expect(
        await readFile(join(original.workspace, "composition-ops.json")),
      ).toEqual(initial);
    }),
);

it.each(["junction", "traversal"])(
  "refuses a history directory reached through %s",
  (kind) =>
    withFolder(async (root) => {
      const source = join(root, "clip.mp4");
      await writeFile(source, sourceClip);
      const saved = await editVideo(
        root,
        source,
        reframe,
        null,
        new AbortController().signal,
      );
      const linked = join(root, "video-edit-linked");
      await symlink(
        saved.workspace,
        linked,
        process.platform === "win32" ? "junction" : "dir",
      );
      const alias =
        kind === "junction"
          ? join(linked, "main.mp4")
          : linked + "/../" + basename(saved.workspace) + "/main.mp4";
      await expect(
        editVideo(
          root,
          alias,
          {
            operation: "video_undo",
            version_id: reframe.version_id,
            source_render_id: randomUUID(),
          },
          null,
          new AbortController().signal,
        ),
      ).rejects.toThrow("could not be completed");
    }),
);

it.each(["video_undo", "video_redo"] as const)(
  "explains missing history for %s",
  (operation) =>
    withFolder(async (root) => {
      const dir = await mkdtemp(join(root, "video-edit-"));
      const source = join(dir, "main.mp4");
      await writeFile(source, sourceClip);
      await expect(
        editVideo(
          root,
          source,
          {
            operation,
            version_id: reframe.version_id,
            source_render_id: randomUUID(),
          },
          null,
          new AbortController().signal,
        ),
      ).rejects.toThrow("edit_no_history");
      expect(await readdir(root)).toEqual([basename(dir)]);
    }),
);
