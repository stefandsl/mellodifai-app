import { PostizError } from "@mellodifai/shared/publishing/postiz";
import { sessionCtx } from "@/lib/ops/context";
import { publishRulesList } from "@/lib/ops/defs/publishing";
import { runOp } from "@/lib/ops/run";
import { connectPostiz } from "@/lib/postiz-settings";

export async function POST(request: Request) {
  const target = new URL(request.url);
  // Next can construct request.url with the internal listener hostname.
  const host = request.headers.get("host") ?? target.host;
  if (request.headers.get("origin") !== target.protocol + "//" + host)
    return Response.json({ error: "owner_required" }, { status: 403 });
  const ctx = await sessionCtx().catch(() => null);
  if (
    !ctx?.user_id ||
    ctx.remote ||
    !(await runOp(publishRulesList, ctx, {})).ok
  )
    return Response.json({ error: "owner_required" }, { status: 403 });
  try {
    const { url, key } = await request.json();
    if (typeof url !== "string" || typeof key !== "string")
      throw new PostizError("postiz_missing");
    return Response.json({
      accounts: await connectPostiz(ctx.user_id, url, key),
    });
  } catch (e) {
    return Response.json(
      { error: e instanceof PostizError ? e.code : "postiz_unavailable" },
      { status: 400 },
    );
  }
}
