import { spawn } from "node:child_process";
import { once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { mediaTool } from "@mellodifai/shared/media-tools";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

// Some WebKit builds ship without Web Audio. Measure the owner's stored take on
// the same 48 kHz clock, retaining one peak per 20 ms while PCM streams through.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ take: string }> },
) {
  const { take } = await params;
  if (!z.string().uuid().safeParse(take).success)
    return new Response(null, { status: 400 });
  const db = await createClient();
  const { data: row } = await db
    .from("takes")
    .select("audio_preview_path")
    .eq("id", take)
    .maybeSingle();
  if (!row?.audio_preview_path) return new Response(null, { status: 404 });
  const { data: link } = await db.storage
    .from("previews")
    .createSignedUrl(row.audio_preview_path, 120);
  if (!link) return new Response(null, { status: 404 });
  const stop = new AbortController();
  const signal = AbortSignal.any([
    stop.signal,
    request.signal,
    AbortSignal.timeout(60000),
  ]);
  try {
    const response = await fetch(link.signedUrl, { signal, cache: "no-store" });
    if (!response.ok || !response.body)
      return new Response(null, { status: 502 });
    const child = spawn(
      mediaTool("ffmpeg"),
      [
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "pipe",
        "-format_whitelist",
        "wav,mp3,flac",
        "-i",
        "pipe:0",
        "-vn",
        "-t",
        "3600",
        "-ar",
        "48000",
        "-ac",
        "1",
        "-f",
        "s16le",
        "pipe:1",
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], signal },
    );
    const peaks: number[] = [];
    let frames = 0,
      peak = 0;
    async function measure() {
      let remainder = Buffer.alloc(0);
      for await (const chunk of child.stdout) {
        const bytes = Buffer.concat([remainder, chunk]);
        const limit = bytes.length - (bytes.length % 2);
        for (let pos = 0; pos < limit; pos += 2) {
          peak = Math.max(peak, Math.abs(bytes.readInt16LE(pos)) / 32768);
          if (++frames % 960 === 0) {
            peaks.push(peak);
            peak = 0;
          }
        }
        remainder = bytes.subarray(limit);
      }
      if (frames % 960) peaks.push(peak);
    }
    const [exit] = await Promise.all([
      once(child, "close"),
      pipeline(
        Readable.fromWeb(
          response.body as Parameters<typeof Readable.fromWeb>[0],
        ),
        child.stdin,
        { signal },
      ),
      measure(),
    ]);
    if (exit[0] !== 0 || !frames) return new Response(null, { status: 422 });
    const count = Math.min(2000, peaks.length);
    const bins = Array.from({ length: count }, (_, i) =>
      Math.max(
        ...peaks.slice(
          Math.floor((i * peaks.length) / count),
          Math.floor(((i + 1) * peaks.length) / count),
        ),
      ),
    );
    return Response.json(
      { duration: frames / 48000, peaks: bins },
      { headers: { "Cache-Control": "private, max-age=600" } },
    );
  } catch {
    return new Response(null, { status: 503 });
  } finally {
    stop.abort();
  }
}
