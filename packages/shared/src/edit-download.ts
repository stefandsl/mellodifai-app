import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { open, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { mediaTool } from "./media-tools.js";

// Render rows name the edited video or XML. Only serve a media file inside
// this song's edit workspace, including after resolving filesystem links.
export async function editDownload(
  directory: string,
  output: string,
  interchange: boolean,
) {
  if (output.split(sep === "/" ? "/" : /[\\/]/u).includes(".."))
    return new Response(null, { status: 404 });
  const name = interchange ? "source.mp4" : basename(output);
  try {
    const song = await realpath(directory);
    const file = await realpath(join(dirname(output), name));
    const parts = relative(song, file).split(sep);
    if (
      parts.length !== 2 ||
      !/^video-edit-[a-zA-Z0-9]+$/u.test(parts[0]!) ||
      !["main.mp4", "short.mp4", "source.mp4"].includes(parts[1]!)
    )
      return new Response(null, { status: 404 });
    const handle = await open(file, "r");
    const filename = interchange ? "source.mp4" : "video.mp4";
    return new Response(
      Readable.toWeb(
        handle.createReadStream({ highWaterMark: 256 * 1024 }),
      ) as ReadableStream<Uint8Array>,
      {
        headers: {
          "Content-Type": "video/mp4",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "private, no-store",
        },
      },
    );
  } catch {
    return new Response(null, { status: 404 });
  }
}

// Resolve both boundaries before opening the source, including junctions on Windows.
export async function previewSource(
  root: string,
  song: string,
  output: string,
  range: string | null,
  metadata = false,
) {
  try {
    const file = await resolvePreview(root, song, output);
    if (metadata) {
      const duration = await measureDuration(file);
      if (!duration) return new Response(null, { status: 422 });
      return Response.json(
        { duration },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const handle = await open(file, "r");
    try {
      const { size } = await handle.stat();
      const headers = new Headers({
        "Accept-Ranges": "bytes",
        "Content-Type": "video/mp4",
        "Cache-Control": "private, no-store",
      });
      const match = range?.match(/^bytes=(\d*)-(\d*)$/u);
      const start =
        match && !match[1]
          ? Math.max(0, size - Number(match[2]))
          : Number(match?.[1] || 0);
      const end =
        match?.[1] && match[2]
          ? Math.min(size - 1, Number(match[2]))
          : size - 1;
      if ((range && (!match || (!match[1] && !match[2]))) || start > end) {
        await handle.close();
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": "bytes */" + size },
        });
      }
      if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
      headers.set("Content-Length", String(end - start + 1));
      return new Response(
        Readable.toWeb(
          handle.createReadStream({ start, end }),
        ) as ReadableStream<Uint8Array>,
        { status: range ? 206 : 200, headers },
      );
    } catch (error) {
      await handle.close();
      throw error;
    }
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function resolvePreview(root: string, song: string, output: string) {
  const [base, directory, file] = await Promise.all([
    realpath(root),
    realpath(song),
    realpath(output),
  ]);
  for (const rel of [relative(base, directory), relative(directory, file)]) {
    if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
      throw Error("Unavailable");
  }
  if (!file.toLowerCase().endsWith(".mp4")) throw Error("Unavailable");
  return file;
}
export async function measureDuration(file: string) {
  const { stdout } = await promisify(execFile)(
    mediaTool("ffprobe"),
    [
      "-v",
      "error",
      "-f",
      "mov",
      "-protocol_whitelist",
      "file",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      file,
    ],
    { windowsHide: true, timeout: 10000 },
  );
  const duration = Math.round(Number(stdout.trim()) * 1000);
  if (!Number.isSafeInteger(duration) || duration <= 0) return 0;
  return duration;
}
export async function sourceFingerprint(file: string) {
  const handle = await open(file, "r");
  try {
    const { size, mtimeMs } = await handle.stat({ bigint: true });
    const hash = createHash("sha256").update(`${size}/${mtimeMs}/`);
    // Bound disk I/O for large renders and ignore mount-local inode and ctime.
    for await (const chunk of handle.createReadStream({
      end: 64 * 1024 - 1,
      autoClose: false,
    }))
      hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}
export async function previewMetadata(
  root: string,
  song: string,
  output: string,
) {
  const file = await resolvePreview(root, song, output);
  const [duration, fingerprint] = await Promise.all([
    measureDuration(file),
    sourceFingerprint(file),
  ]);
  return { duration, fingerprint };
}
