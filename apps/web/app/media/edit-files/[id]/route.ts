import { join } from "node:path";
import { editDownload } from "@mellodifai/shared/edit-download";
import { z } from "zod";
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
  const { data } = await db
    .from("renders")
    .select("path,interchange_path,versions!inner(project_id,lang)")
    .eq("id", id)
    .eq("owner_id", claims.sub)
    .eq("kind", "edit")
    .maybeSingle();
  if (!data?.path) return new Response(null, { status: 404 });
  const version = Array.isArray(data.versions)
    ? data.versions[0]
    : data.versions;
  if (!version) return new Response(null, { status: 404 });
  const root =
    process.env.RUNNER_TEMP ?? process.env.MELLODIFAI_ROOT ?? "E:/mellodifai";
  return editDownload(
    join(root, "projects", version.project_id, version.lang),
    data.path,
    !!data.interchange_path,
  );
}
