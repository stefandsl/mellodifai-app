import Link from "next/link";
import { publishingOffMessage } from "@/lib/publishing-off";
import { st } from "@/lib/studio/i18n";

// Shown instead of the Pubblica pages while MDF_PUBLISHING=off (lib/publishing-off.ts).
export function PublishingOffNotice({ lang = "it" }: { lang?: "it" | "en" }) {
  return (
    <div
      role="status"
      className="max-w-2xl space-y-3 rounded-2xl bg-[var(--surface-1)] p-5 text-sm leading-relaxed ring-1 ring-[var(--hairline)]"
    >
      <p>{publishingOffMessage(lang)}</p>
      <Link
        href="/settings#keys"
        className="inline-flex h-9 items-center rounded-full bg-[var(--surface-2)] px-4 font-medium text-[var(--fg)] outline-none hover:bg-[var(--surface-glass-hover)] focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
      >
        {st(lang, "publishing.openKeys")}
      </Link>
    </div>
  );
}
