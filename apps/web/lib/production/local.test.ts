// @vitest-environment node
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { desktopRoot, ownerStudio } from "./access";
import { byteRange, type MediaIndex, serveMedia } from "./media";
import { emptyWorkspace } from "./model";
import { commitWorkspace, readWorkspace } from "./store";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "studio-test-")));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("Owner-only storage", () => {
  const h = (input: Record<string, string> = {}) =>
    new Headers({ host: "127.0.0.1:46300", ...input });
  it("only enables local access with the desktop flag and a matching owner profile", async () => {
    const env = {
      NODE_ENV: "test" as const,
      MDF_DESKTOP: "1",
      MELLODIFAI_ROOT: root,
    };
    expect(desktopRoot(h(), env)).toBe(root);
    for (const hdr of [
      h({ host: "example.org" }),
      h({ "x-forwarded-host": "malicious.example" }),
      h({ "x-forwarded-for": "192.0.2.1" }),
      h({ "x-mdf-remote": "1" }),
      h({ "cf-connecting-ip": "127.0.0.1" }),
      h({ "sec-fetch-site": "cross-site" }),
      h({ "sec-fetch-site": "same-site" }),
      h({
        "sec-fetch-site": "cross-site",
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
      }),
    ])
      expect(desktopRoot(hdr, env)).toBeNull();
    expect(desktopRoot(h(), { ...env, MDF_DESKTOP: "0" })).toBeNull();
    const owner = "owner@example.invalid";
    expect(await ownerStudio(h(), owner, "admin", env)).toBeNull();
    await mkdir(join(root, "config"));
    await writeFile(
      join(root, "config", "owner.json"),
      JSON.stringify({ email: owner }),
    );
    expect(await ownerStudio(h(), owner, "admin", env)).toBe(
      join(root, "studio"),
    );
    expect(
      await ownerStudio(h(), "other@example.invalid", "admin", env),
    ).toBeNull();
    expect(await ownerStudio(h(), owner, "member", env)).toBeNull();
  });
  it("allows exactly one writer to claim a revision and ignores temporary files", async () => {
    const next = { ...emptyWorkspace(), revision: 1 };
    expect(await readWorkspace(root)).toEqual(emptyWorkspace());
    const results = await Promise.all([
      commitWorkspace(root, next),
      commitWorkspace(root, next),
    ]);
    expect(results.sort()).toEqual([false, true]);
    await writeFile(join(root, "leftover.tmp"), "{");
    expect(await readWorkspace(root)).toEqual(next);
    await writeFile(join(root, "000000000002.json"), "{}");
    await expect(readWorkspace(root)).rejects.toThrow();
  });
});

describe("Range streaming", () => {
  const id = "a".repeat(32);
  const bytes = Buffer.from("abcdefghij");
  const url = `http://localhost/api/studio/media/${id}`;
  async function asset(data: Buffer = bytes) {
    const path = join(root, "test.mp4");
    await writeFile(path, data);
    const info = await stat(path);
    return { [id]: { path, size: info.size, modified: info.mtimeMs } };
  }
  async function response(index: MediaIndex, range: string, method = "GET") {
    return serveMedia(
      new Request(url, { method, headers: { Range: range } }),
      id,
      index,
    );
  }
  it.each([
    ["bytes=1-3", 1, 3],
    ["bytes=-3", 7, 9],
    ["bytes=5-", 5, 9],
    ["bytes=0-1000", 0, 9],
    ["bytes=-100", 0, 9],
  ] as const)("reads just %s", async (range, start, end) => {
    const result = await response(await asset(), range);
    expect(result.status).toBe(206);
    expect(result.headers.get("content-range")).toBe(
      `bytes ${start}-${end}/10`,
    );
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(await result.text()).toBe(bytes.subarray(start, end + 1).toString());
  });
  it("refuses ambiguous, out-of-bounds and empty ranges", async () => {
    for (const value of [
      "bytes=-",
      "bytes=-0",
      "bytes=12-",
      "bytes=4-1",
      "bytes=0-2,4-7",
      "x=0-9",
    ])
      expect(byteRange(value, 10)).toBeNull();
    const result = await response(await asset(), "bytes=10-");
    expect(result.status).toBe(416);
    expect(result.headers.get("content-range")).toBe("bytes */10");
  });
  it("supports metadata and full reads and drops stale or unknown file identifiers", async () => {
    const index = await asset();
    const head = await response(index, "bytes=2-", "HEAD");
    expect(head.headers.get("content-length")).toBe("8");
    expect(head.body).toBeNull();
    const whole = await serveMedia(new Request(url), id, index);
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe("abcdefghij");
    expect((await serveMedia(new Request(url), `../${id}`, index)).status).toBe(
      404,
    );
    await writeFile(index[id].path, "changed");
    expect((await response(index, "bytes=0-")).status).toBe(404);
  });
  it("closes cleanly on request abort and reader cancellation during a seek", async () => {
    const index = await asset(Buffer.alloc(2 ** 20, 1));
    for (const method of ["abort", "cancel"]) {
      const abort = new AbortController();
      const result = await serveMedia(
        new Request(url, { signal: abort.signal }),
        id,
        index,
      );
      const reader = result.body?.getReader();
      expect((await reader?.read())?.done).toBe(false);
      if (method === "abort") abort.abort();
      else await reader?.cancel();
      expect((await reader?.read())?.done).toBe(true);
    }
  });
});
