import Link from "next/link";
import { pt } from "@/components/studio/publishing/copy";
import { PostizSettings } from "@/components/studio/publishing/postiz-controls";
import { PublishSettings } from "@/components/studio/publishing/publish-settings";
import { PublishingOffNotice } from "@/components/studio/publishing/publishing-off-notice";
import { StudioPage } from "@/components/studio/studio-shell";
import { requireProfile } from "@/lib/auth";
import { getLocale } from "@/lib/locale";
import { sessionCtx } from "@/lib/ops/context";
import { publishRulesList } from "@/lib/ops/defs/publishing";
import { runOp } from "@/lib/ops/run";
import { inspectPostiz } from "@/lib/postiz-settings";
import { publishingOff } from "@/lib/publishing-off";

// Settings > Pubblicazione: standing rules and waiting approval cards. The database refuses
// anything but the owner's local admin session.
export default async function PublishingSettingsPage() {
  const [{ profile }, lang] = await Promise.all([
    requireProfile(),
    getLocale(),
  ]);
  const ctx = await sessionCtx().catch(() => null);
  const result =
    ctx && !ctx.remote && profile.role === "admin"
      ? await runOp(publishRulesList, ctx, {})
      : null;
  const back = (
    <Link
      href="/settings"
      className="text-sm underline-offset-4 hover:underline"
    >
      {pt(lang, "backSettings")}
    </Link>
  );
  if (publishingOff() && !result?.ok)
    return (
      <StudioPage title={pt(lang, "settings")} actions={back}>
        <PublishingOffNotice lang={lang} />
      </StudioPage>
    );
  if (!result?.ok || "committed" in result)
    return (
      <StudioPage title={pt(lang, "settings")} actions={back}>
        <p className="text-muted-foreground">{pt(lang, "notAdmin")}</p>
      </StudioPage>
    );
  const postiz = await inspectPostiz(profile.id);
  return (
    <StudioPage title={pt(lang, "settings")} actions={back}>
      <PostizSettings {...postiz} />
      {publishingOff() ? (
        <PublishingOffNotice lang={lang} />
      ) : (
        <PublishSettings
          connectedPlatforms={postiz.accounts
            .filter((a) => a.healthy)
            .map((a) => a.platform)}
          rules={result.data.rules}
          approvals={result.data.approvals}
        />
      )}
    </StudioPage>
  );
}
