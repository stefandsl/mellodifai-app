import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { mediaTool } from "@mellodifai/shared/media-tools";
import { beforeAll, expect, it, vi } from "vitest";
import { authorizeStage } from "../src/authorization.js";
import { InMemoryDb } from "../src/db.js";
import type { StageContext } from "../src/loop.js";
import { workerTempDir } from "../src/runtime.js";
import { videoEdit } from "../src/stages/video-edit.js";
import {
  editorEnvironment,
  editVideo,
  timedWords,
} from "../src/video-edit/engine.js";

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

vi.mock("../src/video-edit/engine.js", { spy: true });

let sourceClip: Buffer;
beforeAll(() =>
  withFolder(async (root) => {
    const source = join(root, "fixture.mp4");
    execFileSync(mediaTool("ffmpeg"), [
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
    sourceClip = await readFile(source);
  }),
);

it.each(["fcpxml", "xmeml", "mp4", "upload failure"])(
  "processes a prior edit as %s",
  async (format) => {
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
      const upload = vi.fn(async () => {});
      const ctx = {
        db,
        job: {
          owner_id,
          payload: {
            operation:
              format === "mp4" || format === "upload failure"
                ? "video_reframe"
                : "video_export_interchange",
            params:
              format === "mp4" || format === "upload failure"
                ? { aspect: "9:16", fit: "fill" }
                : { format },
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
      await writeFile(source, sourceClip);
      if (format === "upload failure") {
        vi.mocked(editVideo).mockImplementationOnce(async () => {
          const workspace = await mkdtemp(join(root, "video-edit-"));
          const path = join(workspace, "main.mp4");
          await writeFile(path, sourceClip);
          return { workspace, path, subtitles: undefined };
        });
        upload.mockRejectedValueOnce(new Error("storage failure"));
        await expect(videoEdit(ctx)).rejects.toThrow("storage failure");
        expect(await readdir(root)).toEqual(["source.mp4"]);
        return;
      }
      const result = await videoEdit(ctx);
      const edited = (await db.getRenderById(edit_render_id))!;
      const prefix = `previews/${owner_id}/${ctx.project.id}/en/${edit_render_id}/`;
      const filename =
        format === "mp4"
          ? "main.mp4"
          : format === "fcpxml"
            ? "edit.fcpxml"
            : "edit.xml";
      expect(result.edit).toEqual({
        render_id: edit_render_id,
        preview_path: prefix + (format === "mp4" ? filename : "source.mp4"),
        subtitle_path: format === "mp4" ? null : prefix + "edit.srt",
        interchange_path: format === "mp4" ? null : prefix + filename,
      });
      if (format === "mp4") {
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
        expect(await readFile(join(edited.path!, "..", "source.mp4"))).toEqual(
          await readFile(source),
        );
        expect(
          await readFile(join(edited.path!, "..", "edit.srt"), "utf8"),
        ).toMatch(/Hello[\s\S]*world/i);
        expect(upload).toHaveBeenCalledWith(
          prefix + "source.mp4",
          source,
          "video/mp4",
        );
      }
      expect(db.renders[0]?.path).toBe(source);
      expect(await videoEdit(ctx)).toEqual(result);
      expect(upload).toHaveBeenCalledTimes(format === "mp4" ? 1 : 3);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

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
it("removes the workspace after a child failure", () =>
  withFolder(async (root) => {
    const source = join(root, "invalid.mp4");
    await writeFile(source, "invalid video");
    await expect(
      editVideo(root, source, reframe, null, new AbortController().signal),
    ).rejects.toThrow("could not be completed");
    expect(await readdir(root)).toEqual(["invalid.mp4"]);
  }));
it("denies a foreign render id even on the authorized version", async () => {
  const db = new InMemoryDb();
  const version_id = randomUUID(),
    owner_id = randomUUID(),
    render_id = randomUUID(),
    project_id = randomUUID();
  db.renders.push({
    id: render_id,
    version_id,
    owner_id: randomUUID(),
    kind: "master",
  });
  await expect(
    authorizeStage(
      db,
      {
        id: randomUUID(),
        owner_id,
        status: "running",
        idempotency_key: "edit",
        stage: "video_edit",
        version_id,
        payload: { render_id },
      },
      {
        id: version_id,
        lang: "en",
        status: "video_review",
        project_id,
        owner_id,
      },
      { id: project_id, owner_id, topic: "fixture", theme: "fixture" },
    ),
  ).rejects.toThrow("Unauthorized render");
});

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
        (reason === "cancel" ? controller : clock).abort();
        await expect(running).rejects.toThrow(
          reason === "cancel" ? "cancelled" : "could not be completed",
        );
        expect(deadline).toHaveBeenCalledWith(15 * 60_000);
        for (const pid of [parent!, descendant])
          expect(() => process.kill(pid, 0)).toThrow();
        expect(await readdir(root)).toEqual(["source.mp4"]);
      } finally {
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
