import { readProgress, renderedFile } from "@mellodifai/shared/studio-files";
import { modeSchema } from "@mellodifai/shared/studio-motion";
import { hiddenMedia, serveMedia } from "@/lib/production/media";
import { desktopViewer } from "@/lib/production/owner";
import { renderStatus } from "@/lib/production/render";
import { readCatalog } from "@/lib/production/store";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ recipe: string }> },
) {
  try {
    const { recipe } = await params;
    if (!/^[a-f0-9]{64}$/u.test(recipe)) return hiddenMedia();
    const viewer = await desktopViewer(request.headers);
    if (!viewer) return hiddenMedia();
    const { studio, owner } = viewer;
    const query = new URL(request.url).searchParams;
    if (!query.has("file")) {
      const result = await renderStatus(studio, recipe, owner);
      return result
        ? Response.json(result, {
            headers: { "Cache-Control": "private, no-store" },
          })
        : hiddenMedia();
    }
    const mode = modeSchema.safeParse(query.get("file"));
    if (!mode.success || !(await readCatalog(studio)).recipes?.[recipe])
      return hiddenMedia();
    const status = await readProgress(studio, recipe, mode.data, owner);
    if (!status || status.request.id !== query.get("id")) return hiddenMedia();
    const file = await renderedFile(studio, status);
    if (!file) return hiddenMedia();
    const id = recipe.slice(0, 32);
    return await serveMedia(request, id, { [id]: file });
  } catch {
    return hiddenMedia();
  }
}
export const HEAD = GET;
