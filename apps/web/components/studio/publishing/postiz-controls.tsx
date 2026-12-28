"use client";
import { PLATFORM_LABELS, type Platform } from "@mellodifai/shared";
import { useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import { publishSocial, retrySocial } from "@/app/actions/publishing";
import { Button } from "@/components/ui/button";
import type { ScheduleView } from "@/lib/ops/defs/publishing";
import { pt, publishingCopy } from "./copy";
export type SocialAccount = {
  platform: Platform;
  accountId: string;
  label: string;
  healthy: boolean;
};
type Lang = "it" | "en";
type Summary = { url: string; accounts: SocialAccount[]; error: string };
const checking: Summary = { url: "", accounts: [], error: "checking" };
const Connection = createContext<Summary>(checking);
export const usePostiz = () => useContext(Connection);
export function PostizConnection({
  inspection,
  children,
}: {
  inspection: Promise<Summary>;
  children: ReactNode;
}) {
  const [summary, setSummary] = useState(checking);
  useEffect(() => {
    let active = true;
    inspection.then((result) => {
      if (active) setSummary(result);
    });
    return () => {
      active = false;
    };
  }, [inspection]);
  return <Connection.Provider value={summary}>{children}</Connection.Provider>;
}
function message(lang: Lang, code: string, fallback: string) {
  const key = "postiz." + code;
  return pt(
    lang,
    Object.hasOwn(publishingCopy[lang], key) ? key : "postiz." + fallback,
  );
}
export function PostizSettings({ lang }: { lang: Lang }) {
  const { url, accounts, error } = usePostiz();
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="grid gap-3">
      <h2 className="text-lg font-medium">{pt(lang, "postiz.brand")}</h2>
      <form
        className="grid max-w-xl gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget,
            data = new FormData(form);
          setBusy(true);
          try {
            const response = await fetch("/api/settings/postiz", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                url: data.get("url"),
                key: data.get("key"),
              }),
            });
            const result = await response.json();
            if (response.ok) {
              router.refresh();
              setNotice(pt(lang, "postiz.saved"));
              const password = form.elements.namedItem("key");
              if (password instanceof HTMLInputElement) password.value = "";
            } else setNotice(message(lang, result.error, "failure"));
          } catch {
            setNotice(pt(lang, "postiz.postiz_unavailable"));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="grid gap-1 text-sm">
          {pt(lang, "postiz.url")}
          <input
            className="rounded-md border bg-background px-3 py-2"
            name="url"
            type="url"
            defaultValue={url}
            required
          />
        </label>
        <label className="grid gap-1 text-sm">
          {pt(lang, "postiz.key")}
          <input
            className="rounded-md border bg-background px-3 py-2"
            name="key"
            type="password"
            autoComplete="new-password"
            required
          />
        </label>
        <Button type="submit" disabled={busy}>
          {pt(lang, "postiz.save")}
        </Button>
      </form>
      <p role="status">
        {notice || (error && message(lang, error, "failure"))}
      </p>
      <ul>
        {accounts.map((a) => (
          <li key={a.accountId}>
            {a.label} ({PLATFORM_LABELS[a.platform]}) · {a.accountId}{" "}
            {a.healthy ? "" : " · " + pt(lang, "postiz.disconnected")}
          </li>
        ))}
      </ul>
    </section>
  );
}
export function ownerConfirmedCancel(plan: ScheduleView) {
  return plan.events.some(
    (event) => event.kind === "cancelled" && event.actor === "session",
  );
}

export function PostizPublish({
  lang,
  accounts,
  versionId,
  draft,
  current,
  canPublish,
}: {
  lang: Lang;
  accounts: SocialAccount[];
  versionId: string;
  draft: ScheduleView["destinations"][number]["draft"];
  current: ScheduleView | null;
  canPublish: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [board, setBoard] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const [caption, setCaption] = useState(draft.description);
  const destinations =
    current?.destinations.filter((d) => d.provider === "postiz") ?? [];
  const availableAccounts = accounts.filter(
    (a) =>
      !destinations.some(
        (d) =>
          d.account_id === a.accountId &&
          !(
            current?.state === "cancelled" &&
            d.state === "unknown" &&
            ownerConfirmedCancel(current)
          ) &&
          !["cancelled", "vetoed", "draft"].includes(d.state),
      ),
  );
  const chosen = availableAccounts.filter(
    (a) => a.healthy && selected.includes(a.accountId),
  );
  const needsBoard = chosen.some((a) => a.platform === "pinterest");
  async function submit(action: () => ReturnType<typeof publishSocial>) {
    setBusy(true);
    try {
      const result = await action();
      if (!result.ok) {
        const key = "postiz." + result.error;
        setError(
          pt(
            lang,
            Object.hasOwn(publishingCopy[lang], key) ? key : result.error,
          ),
        );
      } else {
        setError("");
        router.refresh();
      }
    } catch {
      setError(pt(lang, "postiz.confirm"));
    } finally {
      setBusy(false);
    }
  }
  const { error: inspectionError } = usePostiz();
  if (!accounts.length && !destinations.length)
    return inspectionError === "checking" ? (
      <p role="status">{pt(lang, "postiz.checking")}</p>
    ) : null;
  return (
    <section className="grid gap-3">
      <h2 className="text-lg font-medium">{pt(lang, "postiz.brand")}</h2>
      {canPublish && availableAccounts.length > 0 && (
        <fieldset className="grid gap-3" disabled={busy}>
          <legend>{pt(lang, "postiz.select")}</legend>
          {availableAccounts.map((a) => (
            <label className="flex items-center gap-2" key={a.accountId}>
              <input
                type="checkbox"
                checked={selected.includes(a.accountId)}
                disabled={!a.healthy}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...selected, a.accountId]
                      : selected.filter((id) => id !== a.accountId),
                  )
                }
              />
              {a.label} ({PLATFORM_LABELS[a.platform]})
            </label>
          ))}
          <label className="text-sm" htmlFor="postiz-caption">
            {pt(lang, "postiz.caption")}
          </label>
          <textarea
            id="postiz-caption"
            className="rounded-md border bg-background px-3 py-2"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
          {needsBoard && (
            <label className="grid gap-1 text-sm">
              {pt(lang, "postiz.board")}
              <input value={board} onChange={(e) => setBoard(e.target.value)} />
            </label>
          )}
          <Button
            disabled={!chosen.length || (needsBoard && !board.trim())}
            onClick={() =>
              submit(() =>
                publishSocial({
                  version_id: versionId,
                  draft: { ...draft, description: caption },
                  accounts: chosen.map((a) => ({
                    platform: a.platform,
                    account_id: a.accountId,
                    ...(a.platform === "pinterest" ? { board } : {}),
                  })),
                }),
              )
            }
          >
            {pt(lang, "postiz.publish")}
          </Button>
        </fieldset>
      )}
      <ul>
        {destinations.map((d) => (
          <li key={d.destination_id}>
            {PLATFORM_LABELS[d.platform]} ·{" "}
            {d.state === "published"
              ? pt(lang, "state.published")
              : d.state === "failed"
                ? pt(lang, "state.failed")
                : d.state === "unknown"
                  ? pt(lang, "postiz.unknown")
                  : pt(lang, "postiz.pending")}{" "}
            {d.error && message(lang, d.error, "check")}{" "}
            {d.state === "published" && d.external_url && (
              <a href={d.external_url}>{d.external_url}</a>
            )}
            {d.retry_allowed && (
              <Button
                disabled={busy}
                onClick={() =>
                  submit(() =>
                    retrySocial({
                      schedule_id: current?.schedule_id,
                      destination_id: d.destination_id,
                    }),
                  )
                }
              >
                {pt(lang, "postiz.retry", {
                  platform: PLATFORM_LABELS[d.platform],
                })}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {destinations.length > 0 && (
        <Button onClick={() => router.refresh()}>
          {pt(lang, "postiz.refresh")}
        </Button>
      )}
      <p role="status">{error}</p>
    </section>
  );
}
