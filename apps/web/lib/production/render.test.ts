// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outputPaths, pendingMotion } from "@mellodifai/shared/studio-files";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyWorkspace } from "./model";
import { cancelRender, queueRender, renderStatus } from "./render";
import { commitWorkspace } from "./store";

const recipe = "a".repeat(64);
const master = { recipe, mode: "master", from: 0 };
const preview = { recipe, mode: "preview", from: 125 };
const owner = randomUUID();
let studio: string;
beforeEach(async () => {
  studio = await realpath(await mkdtemp(join(tmpdir(), "render-stage-")));
  const edition = {
    id: "song",
    fingerprint: "r2",
    recordings: [{ id: "a" }, { id: "b", motion: { id: recipe } }],
  };
  await writeFile(
    join(studio, "catalog.json"),
    JSON.stringify({
      index: {},
      catalog: { schema: 1, families: [{ editions: [edition] }] },
      recipes: { [recipe]: { id: recipe, duration: 130 } },
    }),
  );
});
afterEach(async () => {
  await rm(studio, { force: true, recursive: true });
});

function review(revision: number, approved: string, fingerprint: string) {
  return commitWorkspace(join(studio, "reviews", owner), {
    ...emptyWorkspace(),
    revision,
    reviews: {
      song: {
        fingerprint,
        approved,
        take: approved,
        notes: [],
        answers: {},
        samples: {},
        releases: {},
      },
    },
  });
}

describe("desktop rendering decisions", () => {
  it("only queues the current owner's matching signed-off master", async () => {
    expect(await queueRender(studio, owner, master)).toBe("review");
    await review(1, "a", "r2");
    expect(await queueRender(studio, owner, master)).toBe("review");
    await review(2, "b", "r1");
    expect(await queueRender(studio, owner, master)).toBe("review");
    await review(3, "b", "r2");
    expect(await queueRender(studio, randomUUID(), master)).toBe("review");
    expect(await pendingMotion(studio)).toBeUndefined();
    expect(await queueRender(studio, owner, master)).toBe("waiting");
    expect(await renderStatus(studio, recipe, owner)).toMatchObject({
      busy: true,
      master: { state: "waiting", seconds: 130, from: 0 },
      preview: null,
    });
  });
  it("makes one clamped excerpt and protects progress and cancellation by owner", async () => {
    const other = randomUUID();
    expect(await queueRender(studio, owner, preview)).toBe("waiting");
    expect(await queueRender(studio, owner, preview)).toBe("busy");
    const result = await renderStatus(studio, recipe, owner);
    expect(result?.preview).toMatchObject({
      from: 118,
      seconds: 12,
      state: "waiting",
    });
    expect((await renderStatus(studio, recipe, other))?.preview).toBeNull();
    const job = await pendingMotion(studio);
    if (!job) throw Error();
    expect(await cancelRender(studio, other, job.id)).toBe(false);
    expect(await cancelRender(studio, owner, randomUUID())).toBe(false);
    expect(await cancelRender(studio, owner, job.id)).toBe(true);
    expect(await cancelRender(studio, owner, job.id)).toBe(true);
    expect((await stat(outputPaths(studio, job).cancel)).isFile()).toBe(true);
  });
  it("does not accept unknown templates, source paths or out-of-range times", async () => {
    for (const input of [
      { ...preview, from: 130 },
      { ...preview, from: -1 },
      { ...preview, path: "/fake.mov" },
      { ...preview, recipe: "c".repeat(64) },
    ]) {
      expect(await queueRender(studio, owner, input)).toBe("invalid");
    }
    expect(await pendingMotion(studio)).toBeUndefined();
  });
});
