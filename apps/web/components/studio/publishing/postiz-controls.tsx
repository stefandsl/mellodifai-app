"use client";
import { PLATFORM_LABELS, type Platform } from "@mellodifai/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { publishSocial, retrySocial } from "@/app/actions/publishing";
import { Button } from "@/components/ui/button";
import type { ScheduleView } from "@/lib/ops/defs/publishing";
export type SocialAccount = {
  platform: Platform;
  accountId: string;
  label: string;
  healthy: boolean;
};
const messages: Record<string, string> = {
  postiz_missing: "Configure the Postiz public API URL and key.",
  postiz_auth: "Postiz refused the API key. Check its permissions.",
  postiz_url: "Use an HTTPS public API URL, or HTTP on localhost.",
  postiz_rejected:
    "Postiz refused this submission. Check the account and post settings.",
  postiz_media: "The worker could not read the approved video.",
  postiz_account: "Reconnect this account in Postiz.",
  postiz_rules: "The video or caption exceeds this platform’s limits.",
  postiz_unavailable: "Postiz could not be reached. Check the URL and service.",
  postiz_response: "Postiz returned an unexpected response.",
  owner_required: "A local owner session is required.",
  lost_handoff_failed: "Postiz reported that publication failed.",
  lost_handoff_unknown: "Postiz has not confirmed the outcome.",
};
export function PostizSettings({
  url,
  accounts,
  error,
}: {
  url: string;
  accounts: SocialAccount[];
  error: string;
}) {
  const [rows, setRows] = useState(accounts);
  const [notice, setNotice] = useState(messages[error] ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <section className="grid gap-3">
      <h2 className="text-lg font-medium">Postiz</h2>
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
              setRows(result.accounts);
              setNotice("Connection verified and saved.");
              const password = form.elements.namedItem("key");
              if (password instanceof HTMLInputElement) password.value = "";
            } else setNotice(messages[result.error] ?? "Connection failed.");
          } catch {
            setNotice(messages.postiz_unavailable ?? "Connection failed.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="grid gap-1 text-sm">
          Postiz public API URL
          <input
            className="rounded-md border bg-background px-3 py-2"
            name="url"
            type="url"
            defaultValue={url}
            required
          />
        </label>
        <label className="grid gap-1 text-sm">
          Postiz API key
          <input
            className="rounded-md border bg-background px-3 py-2"
            name="key"
            type="password"
            autoComplete="new-password"
            required
          />
        </label>
        <Button type="submit" disabled={busy}>
          Test connection and save
        </Button>
      </form>
      <p role="status">{notice}</p>
      <ul>
        {rows.map((a) => (
          <li key={a.accountId}>
            {a.label} ({PLATFORM_LABELS[a.platform]}) · {a.accountId}{" "}
            {a.healthy ? "" : " - disconnected"}
          </li>
        ))}
      </ul>
    </section>
  );
}
export function PostizPublish({
  accounts,
  versionId,
  draft,
  current,
  canPublish,
}: {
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
      if (!result.ok) setError(result.error);
      else {
        setError("");
        router.refresh();
      }
    } catch {
      setError("Could not confirm the request. Refresh to check its status.");
    } finally {
      setBusy(false);
    }
  }
  if (!accounts.length && !destinations.length) return null;
  return (
    <section className="grid gap-3">
      <h2 className="text-lg font-medium">Postiz</h2>
      {canPublish && availableAccounts.length > 0 && (
        <fieldset className="grid gap-3" disabled={busy}>
          <legend>Select accounts</legend>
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
            Caption
          </label>
          <textarea
            id="postiz-caption"
            className="rounded-md border bg-background px-3 py-2"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
          {needsBoard && (
            <label className="grid gap-1 text-sm">
              Pinterest board ID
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
            Publish to selected accounts
          </Button>
        </fieldset>
      )}
      <ul>
        {destinations.map((d) => (
          <li key={d.destination_id}>
            {PLATFORM_LABELS[d.platform]} ·{" "}
            {d.state === "published"
              ? "Published"
              : d.state === "failed"
                ? "Failed"
                : d.state === "unknown"
                  ? "Unconfirmed"
                  : "Pending"}{" "}
            {d.error && (messages[d.error] ?? "Check this post in Postiz.")}{" "}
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
                Retry {PLATFORM_LABELS[d.platform]}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {destinations.length > 0 && (
        <Button onClick={() => router.refresh()}>Refresh status</Button>
      )}
      <p role="status">{error}</p>
    </section>
  );
}
