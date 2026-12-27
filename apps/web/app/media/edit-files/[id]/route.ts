import { join } from "node:path";
import { editDownload, previewSource } from "@mellodifai/shared/edit-download";
import { headers } from "next/headers";
import { z } from "zod";
import { isRemote } from "@/lib/remote";
import { createClient, getSessionClaims } from "@/lib/supabase/server";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return new Response(null, { status: 404 });
  const claims = await getSessionClaims();
  if (!claims) return new Response(null, { status: 404 });
  const db = await createClient();
  const preview = new URL(_request.url).searchParams.has("preview");
  if (preview && isRemote(await headers()))
    return new Response(null, { status: 404 });
  const query = db
    .from("renders")
    .select("path,interchange_path,versions!inner(project_id,lang)")
    .eq("id", id)
    .eq("owner_id", claims.sub);
  const { data } = await (preview
    ? query.in("kind", ["master", "visualizer"])
    : query.eq("kind", "edit")
  ).maybeSingle();
  if (!data?.path) return new Response(null, { status: 404 });
  const version = Array.isArray(data.versions)
    ? data.versions[0]
    : data.versions;
  if (!version) return new Response(null, { status: 404 });
  const root =
    process.env.RUNNER_TEMP ?? process.env.MELLODIFAI_ROOT ?? "E:/mellodifai";
  if (preview)
    return previewSource(
      root,
      join(root, "projects", version.project_id, version.lang),
      data.path,
      _request.headers.get("range"),
      new URL(_request.url).searchParams.get("preview") === "metadata",
    );
  return editDownload(
    join(root, "projects", version.project_id, version.lang),
    data.path,
    !!data.interchange_path,
  );
}
