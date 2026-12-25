import { assetId, hiddenMedia, serveMedia } from "@/lib/production/media";
import { desktopViewer } from "@/lib/production/owner";
import { readCatalog } from "@/lib/production/store";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!assetId.test(id)) return hiddenMedia();
  try {
    const viewer = await desktopViewer(request.headers);
    if (!viewer) return hiddenMedia();
    return await serveMedia(
      request,
      id,
      (await readCatalog(viewer.studio)).index,
    );
  } catch {
    return hiddenMedia();
  }
}

export const HEAD = GET;
