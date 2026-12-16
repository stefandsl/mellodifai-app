import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  masterDirectory,
  outputPaths,
  pendingMotion,
  readProgress,
  renderedFile,
  renderPaths,
  renderSpace,
  requestMotion,
} from "@mellodifai/shared/studio-files";
import {
  type MotionRecipe,
  type MotionRequest,
  motionRange,
  renderBudget,
  renderIntent,
} from "@mellodifai/shared/studio-motion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDb } from "../src/db.js";
import { WorkerLoop } from "../src/loop.js";
import { allowedAsset, recipeId, verifyMotion } from "../src/studio/canvas.js";
import { studioStage } from "../src/studio/jobs.js";
import { StorageLow } from "../src/studio/render.js";

let studio: string;
let home: string;
let job: MotionRequest;
let recipe: MotionRecipe;
const owner = randomUUID();
const controller = new AbortController();
const env = (): NodeJS.ProcessEnv => ({
  MDF_DESKTOP: "1",
  MELLODIFAI_ROOT: home,
  NODE_ENV: "test",
});
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "motion-test-"));
  studio = join(home, "studio");
  const data = {
    language: "FR",
    duration: 20,
    gain: 0,
    assets: {},
    audio: {
      path: join(home, "demo.wav"),
      hash: "b".repeat(64),
      size: 11,
      modified: 1,
    },
  };
  recipe = { ...data, id: recipeId(data) };
  job = {
    owner,
    id: randomUUID(),
    created: Date.now(),
    mode: "preview",
    from: 15,
    recipe: recipe.id,
  };
  await requestMotion(studio, job);
  await writeFile(
    join(studio, "catalog.json"),
    JSON.stringify({ recipes: { [recipe.id]: recipe } }),
  );
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("Studio templates", () => {
  it("discards a failed encode before the first progress event", async () => {
    const stage = studioStage(owner, env(), async (_recipe, _job, file) => {
      await writeFile(file, "partial");
      throw new Error("cancelled during setup");
    });
    expect(await stage?.(controller.signal)).toBe(true);
    const names = await readdir(outputPaths(studio, job).target);
    expect(names.filter((name) => name.endsWith(".mp4"))).toEqual([]);
    expect(
      (await readProgress(studio, recipe.id, job.mode, owner))?.state,
    ).toBe("failed");
  });
  it("keeps an existing video even when it appeared during encoding", async () => {
    const { target, video } = outputPaths(studio, job);
    await mkdir(target, { recursive: true });
    const stage = studioStage(owner, env(), async (_recipe, _job, file) => {
      await writeFile(video, "existing", { flag: "wx" });
      await writeFile(file, "partial");
    });
    expect(await stage?.(controller.signal)).toBe(true);
    expect(await readFile(video, "utf8")).toBe("existing");
    expect(
      (await readProgress(studio, recipe.id, job.mode, owner))?.state,
    ).toBe("failed");
  });
  it("leaves the desktop startup reserve intact after a render", () => {
    const GiB = 1024 ** 3;
    expect(renderBudget("preview", 12, 5 * GiB).enough).toBe(false);
    expect(renderBudget("preview", 12, 6 * GiB).enough).toBe(true);
    expect(renderBudget("master", 240, 6 * GiB).enough).toBe(false);
    expect(renderBudget("master", 240, 8 * GiB).enough).toBe(true);
    expect(renderBudget("master", 240, 5 * GiB, 4 * GiB).enough).toBe(false);
    expect(renderBudget("master", 240, 6 * GiB, 4 * GiB)).toMatchObject({
      separate: true,
      enough: true,
      estimatedBytes: 1_920_000_000,
    });
    expect(renderBudget("master", 240, 6 * GiB, 1 * GiB).enough).toBe(false);
  });
  it("uses only a configured local folder for 4K videos and keeps private state in the app", async () => {
    expect(() => masterDirectory("../exports")).toThrow();
    expect(() => masterDirectory("//network/share")).toThrow();
    const dir = join(home, "exports");
    await mkdir(dir);
    vi.stubEnv("MELLODIFAI_STUDIO_MASTERS", dir);
    try {
      const paths = outputPaths(studio, { ...job, mode: "master", from: 0 });
      expect(paths.mediaDir).toBe(join(dir, job.recipe));
      expect(paths.status.startsWith(studio)).toBe(true);
      expect(paths.video.startsWith(dir)).toBe(true);
      expect(outputPaths(studio, job).video.startsWith(studio)).toBe(true);
      expect((await renderSpace(studio, dir, "master", 240)).separate).toBe(
        false,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("recovers if the previous worker stopped after clearing its request", async () => {
    const old = { pid: 2147483647, request: randomUUID() };
    const pidProbe = vi.spyOn(process, "kill").mockImplementationOnce(() => {
      throw Object.assign(new Error("not running"), { code: "ESRCH" });
    });
    try {
      await writeFile(renderPaths(studio).lock, JSON.stringify(old));
      const render = vi.fn(
        async (_recipe: MotionRecipe, _job: MotionRequest, path: string) => {
          await writeFile(path, "test video");
        },
      );
      const stage = studioStage(owner, env(), render);
      expect(await stage?.(controller.signal)).toBe(false);
      expect(pidProbe).toHaveBeenCalledWith(old.pid, 0);
      expect(await stage?.(controller.signal)).toBe(true);
      expect(render).toHaveBeenCalledOnce();
    } finally {
      pidProbe.mockRestore();
    }
  });
  it("leaves a live worker's request and lock alone", async () => {
    const active = { pid: process.pid, request: job.id };
    await writeFile(renderPaths(studio).lock, JSON.stringify(active));
    const render = vi.fn();
    expect(await studioStage(owner, env(), render)?.(controller.signal)).toBe(
      false,
    );
    expect(render).not.toHaveBeenCalled();
    expect(await pendingMotion(studio)).toEqual(job);
    expect(
      JSON.parse(await readFile(renderPaths(studio).lock, "utf8")),
    ).toEqual(active);
  });
  it("polls the normal queue first and propagates worker shutdown into a local job", async () => {
    const db = new InMemoryDb();
    const claim = vi.spyOn(db, "claim");
    let notify: (signal: AbortSignal) => void;
    const invoked = new Promise<AbortSignal>((resolve) => {
      notify = resolve;
    });
    const studioStep = vi.fn(async (signal: AbortSignal) => {
      notify(signal);
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      return true;
    });
    const loop = new WorkerLoop({
      db,
      stages: {},
      workerId: "one",
      studio: studioStep,
    });
    const result = loop.runOnce();
    const signal = await invoked;
    expect(claim).toHaveBeenCalledBefore(studioStep);
    await loop.stop();
    expect(signal.aborted).toBe(true);
    expect(await result).toBe(true);
    expect(await loop.runOnce()).toBe(false);
    expect(studioStep).toHaveBeenCalledOnce();
  });
  it("takes a bounded excerpt on exact video frames", () => {
    expect(motionRange(job, 20)).toEqual({
      first: 240,
      frames: 360,
      width: 960,
      height: 540,
    });
    expect(motionRange(job, 5)).toEqual({
      first: 0,
      frames: 150,
      width: 960,
      height: 540,
    });
    expect(motionRange({ ...job, mode: "master" }, 20)).toMatchObject({
      width: 3840,
      height: 2160,
      first: 0,
      frames: 600,
    });
    expect(renderIntent.safeParse({ ...job, path: "input.mp4" }).success).toBe(
      false,
    );
  });
  it("only exposes exact template, language and asset paths to the canvas", () => {
    expect(allowedAsset("motore/lang/fr.js", "FR2")).toBe(true);
    expect(allowedAsset("motore/fonts/Display.ttf", "FR2")).toBe(true);
    expect(allowedAsset("FR2/lines.json", "FR2")).toBe(true);
    for (const name of [
      "motore/lang/es.js",
      "FR/lines.json",
      "../secret",
      "motore/assets/stickers/../private.png",
      "motore/tools/render.mjs",
      "FR2/song.wav",
      "file:///data",
      "motore/fonts/some.js",
    ])
      expect(allowedAsset(name, "FR2")).toBe(false);
  });
  it("rejects a changed audio file or modified recipe before launching a browser", async () => {
    await writeFile(recipe.audio.path, "changed");
    await expect(verifyMotion(recipe)).rejects.toThrow("Recording changed");
    await expect(verifyMotion({ ...recipe, gain: 6 })).rejects.toThrow(
      "Invalid motion recipe",
    );
  });
  it("requires the desktop owner and never runs a second request concurrently", async () => {
    const render = vi.fn(async () => {});
    expect(
      studioStage(owner, { ...env(), MDF_DESKTOP: "0" }, render),
    ).toBeUndefined();
    expect(studioStage(undefined, env(), render)).toBeUndefined();
    expect(
      await studioStage(randomUUID(), env(), render)?.(controller.signal),
    ).toBe(false);
    expect(await requestMotion(studio, { ...job, id: randomUUID() })).toBe(
      false,
    );
    expect(render).not.toHaveBeenCalled();
  });
  it("persists verifiable private output and allows exactly one worker to claim it", async () => {
    const render = vi.fn(
      async (_recipe: MotionRecipe, _job: MotionRequest, path: string) => {
        await writeFile(path, "test video");
      },
    );
    const run = studioStage(owner, env(), render);
    if (!run) throw Error();
    const outcomes = await Promise.all([
      run(controller.signal),
      run(controller.signal),
    ]);
    expect(outcomes.sort()).toEqual([false, true]);
    expect(render).toHaveBeenCalledTimes(1);
    const answer = await readProgress(studio, recipe.id, job.mode, owner);
    if (!answer) throw Error();
    expect(answer.state).toBe("ready");
    expect(await renderedFile(studio, answer)).toMatchObject({ size: 10 });
    expect(
      await readProgress(studio, recipe.id, job.mode, randomUUID()),
    ).toBeUndefined();
    await writeFile(outputPaths(studio, job).video, "different output");
    expect(await renderedFile(studio, answer)).toBeUndefined();
    expect(await pendingMotion(studio)).toBeUndefined();
  });
  it("accepts cancellation while queued without invoking the engine", async () => {
    const render = vi.fn(async () => {});
    await writeFile(outputPaths(studio, job).cancel, "");
    await studioStage(owner, env(), render)?.(controller.signal);
    expect(render).not.toHaveBeenCalled();
    expect(
      (await readProgress(studio, recipe.id, job.mode, owner))?.state,
    ).toBe("cancelled");
    expect(await pendingMotion(studio)).toBeUndefined();
  });
  it("reports lack of space without corrupting the imported catalog", async () => {
    await studioStage(owner, env(), async () => {
      throw new StorageLow();
    })?.(controller.signal);
    expect(
      (await readProgress(studio, recipe.id, job.mode, owner))?.state,
    ).toBe("space");
    expect(await pendingMotion(studio)).toBeUndefined();
  });
});
