import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { STOCK_BACKGROUNDS } from "@mellodifai/shared";
import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Redirects to a freshly signed link for a stored file. Signing runs as the signed-in user, so
// the storage policies decide who may read it. `download` names the file as an attachment.
// Song files live in the previews bucket (their paths start with previews/ or edits/); the Video
// Studio's uploads and stock backgrounds in the uploads bucket, linked as /media/uploads/<path>.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  if (
    process.env.MDF_STOCK_DIR &&
    path[0] === "uploads" &&
    STOCK_BACKGROUNDS.includes(path.slice(1).join("/"))
  ) {
    const file = await readFile(
      join(process.env.MDF_STOCK_DIR, basename(path.join("/"))),
    );
    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }
  const download = request.nextUrl.searchParams.get("download");
  const db = await createClient();
  const uploads = path[0] === "uploads" && path.length > 1;
  const bucket = db.storage.from(uploads ? "uploads" : "previews");
  const object = (uploads ? path.slice(1) : path).join("/");
  // Keep the XML and subtitles in the editor's origin. Following a redirect
  // to storage turns the anchor download into a cross-origin navigation.
  if (
    path[0] === "previews" &&
    download === path.at(-1) &&
    (download === "edit.fcpxml" ||
      download === "edit.xml" ||
      download === "edit.srt")
  ) {
    const { data } = await bucket
      .download(object, undefined, { signal: request.signal })
      .asStream();
    if (!data) return new NextResponse(null, { status: 404 });
    return new Response(data, {
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="${download}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
  const { data } = await bucket.createSignedUrl(
    object,
    3600,
    download ? { download } : undefined,
  );
  if (!data?.signedUrl) return new NextResponse(null, { status: 404 });
  // The browser may reuse the redirect well within the link's hour.
  return NextResponse.redirect(data.signedUrl, {
    status: 307,
    headers: { "Cache-Control": "private, max-age=600" },
  });
}
