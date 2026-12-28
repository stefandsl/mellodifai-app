import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

import { mediaUrl } from "@/lib/media";

const sign = vi.hoisted(() => vi.fn());
const download = vi.hoisted(() => vi.fn());
const stream = vi.hoisted(() => vi.fn());
const bucket = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    storage: {
      from: (name: string) => {
        bucket(name);
        return { createSignedUrl: sign, download };
      },
    },
  }),
}));

import { GET } from "./route";

const path = "previews/u/p/it/take-2 preview.mp3";
const call = (url: string) =>
  GET(new NextRequest(`http://localhost${url}`), {
    params: Promise.resolve({
      path: decodeURI(url.split("?")[0].slice("/media/".length)).split("/"),
    }),
  });

beforeEach(() => {
  sign.mockReset();
  bucket.mockReset();
  download.mockReset().mockReturnValue({ asStream: stream });
  stream.mockReset();
});

it("links a stored path under /media, escaping each segment", () => {
  expect(mediaUrl(path)).toBe("/media/previews/u/p/it/take-2%20preview.mp3");
});

it("redirects to a freshly signed link on every request", async () => {
  sign.mockResolvedValue({ data: { signedUrl: "http://s/sign/a?token=t" } });
  const response = await call(mediaUrl(path));
  expect(sign).toHaveBeenCalledWith(path, 3600, undefined);
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("http://s/sign/a?token=t");
  expect(response.headers.get("cache-control")).toBe("private, max-age=600");
});

it("passes the download name on, so storage sends an attachment", async () => {
  sign.mockResolvedValue({ data: { signedUrl: "http://s/sign/a?token=t" } });
  await call(`${mediaUrl(path)}?download=Song.mp3`);
  expect(sign).toHaveBeenCalledWith(path, 3600, { download: "Song.mp3" });
});

it("answers 404 when the file is missing or not the reader's", async () => {
  sign.mockResolvedValue({ data: null, error: { message: "not found" } });
  const response = await call(mediaUrl(path));
  expect(response.status).toBe(404);
});

it("signs Video Studio uploads from the uploads bucket", async () => {
  sign.mockResolvedValue({ data: { signedUrl: "http://s/sign/u?token=t" } });
  const response = await call("/media/uploads/u1/a%20b.png");
  expect(bucket).toHaveBeenCalledWith("uploads");
  expect(sign).toHaveBeenCalledWith("u1/a b.png", 3600, undefined);
  expect(response.status).toBe(307);
  await call(mediaUrl(path));
  expect(bucket).toHaveBeenLastCalledWith("previews");
});

it("serves the installed stock JPEG before trying private storage", async () => {
  vi.stubEnv(
    "MDF_STOCK_DIR",
    resolve(import.meta.dirname, "../../../../../packages/visualizer/stock"),
  );
  try {
    const response = await call("/media/uploads/stock/visualizer/bg-01.jpg");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(
      Array.from(new Uint8Array(await response.arrayBuffer()).slice(0, 2)),
    ).toEqual([255, 216]);
    expect(sign).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(["edit.fcpxml", "edit.xml", "edit.srt"])(
  "serves %s as an attachment without navigating the editor to storage",
  async (name) => {
    sign.mockResolvedValue({
      data: { signedUrl: "http://storage/attachment" },
    });
    stream.mockResolvedValue({ data: new Response("export bytes").body });
    const response = await call(
      `/media/previews/u/p/it/render/${name}?download=${name}`,
    );
    expect(download).toHaveBeenCalledWith(
      `previews/u/p/it/render/${name}`,
      undefined,
      { signal: expect.anything() },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="${name}"`,
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("export bytes");
  },
);

it("returns 404 when storage denies the export download", async () => {
  stream.mockResolvedValue({ data: null, error: { message: "not found" } });
  const response = await call(
    "/media/previews/u/p/it/render/edit.srt?download=edit.srt",
  );
  expect(response.status).toBe(404);
  expect(sign).not.toHaveBeenCalled();
});
