"use client";
import { useCallback } from "react";
import { formatJobError } from "@/lib/job-error";
import { useLocale } from "./locale-provider";
import { useWorkerState } from "./studio/worker-state";

export function useJobError() {
  const lang = useLocale();
  const { isDesktop, customEngineFolder } = useWorkerState();
  return useCallback(
    (text: string) =>
      formatJobError(text, lang, { isDesktop, customEngineFolder }),
    [lang, isDesktop, customEngineFolder],
  );
}
