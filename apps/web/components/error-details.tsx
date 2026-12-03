"use client";
import { t } from "@mellodifai/shared";
import { useWorkerState } from "@/components/studio/worker-state";
import { formatJobError } from "@/lib/job-error";
import { useLocale } from "./locale-provider";

// Short worker errors are actionable (missing key, kie recovery, quota) and stay visible;
// long technical dumps are folded away. File paths are always stripped.
const SHORT_ERROR = 200;

export function ErrorDetails({ text }: { text: string }) {
  const lang = useLocale();
  const { customEngineFolder, isDesktop } = useWorkerState();
  const formatted = formatJobError(text, lang, {
    customEngineFolder,
    showTechnicalDetails: !isDesktop,
  });
  if (formatted.length <= SHORT_ERROR)
    return (
      <p role="alert" className="text-sm">
        {formatted}
      </p>
    );
  return (
    <details role="alert" className="mt-1 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">
        {t(lang, "error.details")}
      </summary>
      <p className="mt-1 break-words font-mono">{formatted}</p>
    </details>
  );
}
