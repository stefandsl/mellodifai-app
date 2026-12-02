import Link from "next/link";
import { StudioPage } from "@/components/studio/studio-shell";
import { requireProfile } from "@/lib/auth";
import { getLocale } from "@/lib/locale";
import { isDesktopApp, resolveProviderKeys } from "@/lib/provider-keys";
import { st } from "@/lib/studio/i18n";
import { workerIsOnline } from "@/lib/worker";

const SONG_COST = 12;

export default async function CreditsPage() {
  const [{ supabase, profile }, lang] = await Promise.all([
    requireProfile(),
    getLocale(),
  ]);
  const { data: worker } = await supabase
    .from("workers")
    .select("id,last_seen,kie_balance,engines")
    .order("last_seen", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  const balance = worker?.kie_balance ?? null;
  const desktop = isDesktopApp();
  const isAdmin = profile.role === "admin";
  const keys = resolveProviderKeys(worker?.engines);
  const kieMissing = keys ? !keys.kie : desktop && balance === null;
  const openRouterMissing = keys ? !keys.openrouter : false;
  const online = workerIsOnline(worker?.last_seen ?? null);
  const locale = lang === "it" ? "it-IT" : "en-US";
  return (
    <StudioPage title={st(lang, "credits.title")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="rounded-2xl bg-[var(--surface-1)] p-6">
          <h2 className="text-[13px] text-[var(--fg-muted)]">
            {st(lang, "credits.kie")}
          </h2>
          {kieMissing ? (
            isAdmin ? (
              <div className="mt-3 space-y-2">
                <p className="text-xl font-medium text-[var(--fg)]">
                  {st(lang, "credits.noKeyTitle")}
                </p>
                <p className="text-sm leading-relaxed text-[var(--fg-muted)]">
                  {st(
                    lang,
                    desktop ? "credits.noKeyHint" : "credits.noKeyServerHint",
                  )}
                </p>
                {desktop ? (
                  <Link
                    href="/settings#keys"
                    className="inline-flex h-9 items-center rounded-full bg-[var(--surface-2)] px-4 text-sm font-medium text-[var(--fg)] outline-none hover:bg-[var(--surface-glass-hover)] focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                  >
                    {st(lang, "keys.openSettings")}
                  </Link>
                ) : null}
              </div>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-[var(--fg-muted)]">
                {st(lang, "credits.noKeyMember")}
              </p>
            )
          ) : (
            <>
              <p className="mt-2 text-5xl font-medium tabular-nums tracking-tight">
                {balance ?? "-"}
              </p>
              <p className="mt-3 text-[var(--fg-muted)]">
                <span className="font-medium text-[var(--fg)] tabular-nums">
                  {balance === null ? "-" : Math.floor(balance / SONG_COST)}
                </span>{" "}
                {st(lang, "credits.songs")}
              </p>
            </>
          )}
          {profile.role === "admin" ? (
            <p className="mt-3 text-[13px] text-balance text-[var(--fg-muted)]">
              {st(lang, "credits.local")}
            </p>
          ) : null}
        </section>
        <section className="rounded-2xl bg-[var(--surface-1)] p-6">
          <h2 className="text-[13px] text-[var(--fg-muted)]">
            {st(lang, "credits.worker")}
          </h2>
          <p className="mt-3 flex items-center gap-2.5 text-xl font-medium">
            <span
              className={`size-2.5 rounded-full ${online ? "bg-[var(--success)]" : "bg-[var(--fg-subtle)]"}`}
            />
            {st(lang, online ? "worker.online" : "worker.offline")}
          </p>
          <p className="mt-3 text-[var(--fg-muted)]">
            {st(lang, "credits.lastSeen")}:{" "}
            <span className="text-[var(--fg)]">
              {worker?.last_seen
                ? new Date(worker.last_seen).toLocaleString(locale)
                : st(lang, "credits.never")}
            </span>
          </p>
        </section>
        {!desktop && isAdmin && openRouterMissing ? (
          <section
            id="openrouter"
            aria-labelledby="openrouter-key-heading"
            className="rounded-2xl bg-[var(--surface-1)] p-6 sm:col-span-2"
          >
            <h2
              id="openrouter-key-heading"
              className="text-[13px] text-[var(--fg-muted)]"
            >
              {st(lang, "keys.openrouter")}
            </h2>
            <div className="mt-3 space-y-2">
              <p className="text-xl font-medium text-[var(--fg)]">
                {st(lang, "credits.noOpenRouterTitle")}
              </p>
              <p className="text-sm leading-relaxed text-[var(--fg-muted)]">
                {st(lang, "credits.noOpenRouterServerHint")}
              </p>
            </div>
          </section>
        ) : null}
      </div>
    </StudioPage>
  );
}
