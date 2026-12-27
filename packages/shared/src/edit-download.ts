import { open, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";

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
      handle.readableWebStream({
        autoClose: true,
      }) as ReadableStream<Uint8Array>,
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
