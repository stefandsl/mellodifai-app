import { open, realpath } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";

export type MediaIndex = Record<
  string,
  { path: string; size: number; modified: number }
>;
const formats = new Map([
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
  [".wav", "audio/wav"],
  [".mp3", "audio/mpeg"],
  [".flac", "audio/flac"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);
export const assetId = /^[a-f0-9]{32}$/u;
export function byteRange(header: string | null, size: number) {
  if (header === null) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start < size &&
    start <= end
    ? { start, end }
    : null;
}
export function hiddenMedia() {
  return new Response(null, {
    status: 404,
    headers: { "Cache-Control": "private, no-store" },
  });
}

// Only the offline import assigns paths. Re-check the canonical path and opened file on
// every request so an edited master or changed junction cannot inherit an old review.
export async function serveMedia(
  request: Request,
  id: string,
  index: MediaIndex,
) {
  const asset = assetId.test(id) ? index[id] : undefined;
  if (!asset || !isAbsolute(asset.path) || /^[/\\]{2}/u.test(asset.path))
    return hiddenMedia();
  const type = formats.get(extname(asset.path).toLowerCase());
  if (
    !type ||
    (await realpath(asset.path).catch(() => null)) !== resolve(asset.path)
  )
    return hiddenMedia();
  const file = await open(asset.path, "r").catch(() => null);
  if (!file) return hiddenMedia();
  let ownedByStream = false;
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.size !== asset.size ||
      info.mtimeMs !== asset.modified
    )
      return hiddenMedia();
    const range = request.headers.get("range");
    const span = byteRange(range, info.size);
    const headers = new Headers({
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'none'; media-src 'self'; img-src 'self'; frame-ancestors 'none'",
    });
    if (!span) {
      headers.set("Content-Range", `bytes */${info.size}`);
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = span;
    headers.set("Content-Length", String(end - start + 1));
    if (range)
      headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
    if (new URL(request.url).searchParams.has("download"))
      headers.set(
        "Content-Disposition",
        `attachment; filename="MellodifAI-${id.slice(0, 8)}${extname(asset.path).toLowerCase()}"`,
      );
    const init = { status: range ? 206 : 200, headers };
    if (request.method === "HEAD") return new Response(null, init);
    // Chrome cancels the previous Range on every seek. Own the file and abort
    // together so a pending read cannot enqueue into a closed web stream.
    let position = start;
    let finished = false;
    let abort: () => void;
    const finish = async () => {
      if (finished) return;
      finished = true;
      request.signal.removeEventListener("abort", abort);
      await file.close();
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        abort = () => {
          if (finished) return;
          controller.close();
          void finish().catch(() => {});
        };
        if (request.signal.aborted) abort();
        else request.signal.addEventListener("abort", abort, { once: true });
      },
      async pull(controller) {
        if (finished) return;
        try {
          const bytes = new Uint8Array(
            Math.min(end - position + 1, 128 * 1024),
          );
          const { bytesRead } = await file.read(
            bytes,
            0,
            bytes.length,
            position,
          );
          if (finished) return;
          if (!bytesRead) throw new Error("Incomplete media");
          position += bytesRead;
          controller.enqueue(bytes.subarray(0, bytesRead));
          if (position > end) {
            controller.close();
            await finish();
          }
        } catch (error) {
          if (!finished) {
            controller.error(error);
            await finish();
          }
        }
      },
      cancel: finish,
    });
    ownedByStream = true;
    return new Response(body, init);
  } finally {
    if (!ownedByStream) await file.close();
  }
}
