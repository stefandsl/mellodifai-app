"use client";

import { Button } from "@astryxdesign/core/Button";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import {
  readLyricsAssistState,
  requestLyricsAssist,
} from "@/app/actions/lyrics-assist";
import { useLocale } from "@/components/locale-provider";
import type { Clip } from "@/lib/studio/clips";
import { st } from "@/lib/studio/i18n";

const state = z.object({
  status: z.string(),
  result: z.object({ lyrics: z.string() }).nullable(),
});
export function RangeLyricsAssist({
  clip,
  text,
  estimate,
  onApply,
}: {
  clip: Clip;
  text: string;
  estimate: number;
  onApply: (s: string) => void;
}) {
  const lang = useLocale();
  const [pending, setPending] = useState(false);
  const [request, setRequest] = useState<{
    id: string;
    original: string;
  } | null>(null);
  useEffect(() => {
    if (!request) return;
    let live = true;
    const timer = setInterval(async () => {
      const reply = await readLyricsAssistState(request.id);
      if (!live) return;
      const data = reply.ok ? state.safeParse(reply.data).data : null;
      if (data?.status === "running" || data?.status === "queued") return;
      live = false;
      setRequest(null);
      if (data?.status === "done" && data.result && text === request.original)
        onApply(data.result.lyrics);
      else toast.error(st(lang, "assist.failed"));
    }, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [request, text, onApply, lang]);
  const cost = new Intl.NumberFormat(lang, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  }).format(estimate);
  return (
    <Button
      label={
        request || pending
          ? st(lang, "assist.working")
          : lang === "it"
            ? `Migliora il testo · stima ${cost}`
            : `Improve lyrics · est. ${cost}`
      }
      isDisabled={!!request || pending || !text.trim()}
      onClick={async () => {
        setPending(true);
        try {
          const reply = await requestLyricsAssist({
            mode: "improve",
            lang: clip.lang,
            lyrics: text,
            title: clip.title,
            style: clip.style,
          });
          if (reply.ok && "id" in reply)
            setRequest({ id: reply.id, original: text });
          else toast.error(st(lang, "assist.failed"));
        } finally {
          setPending(false);
        }
      }}
    />
  );
}
