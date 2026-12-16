"use client";

import { useClipboard } from "@astryxdesign/core/hooks";
import { cn } from "cn";
import { Check, ChevronDown, Copy, FileAudio2 } from "lucide-react";
import Image from "next/image";
import type { ComponentProps, ReactNode } from "react";
import { toast } from "sonner";
import { useLocale } from "@/components/locale-provider";
import type {
  Change,
  Edition,
  Language,
  Recording,
  Task,
  Workspace,
} from "@/lib/production/model";
import { languageName } from "../create/language-picker";
import { IconButton } from "../ui";

export type Translate = (it: string, en: string) => string;
export type Save = (change: Change) => Promise<Workspace | undefined>;
export type Panel = "review" | "lyrics" | "scenes" | "release";

export function useText(): Translate {
  const locale = useLocale();
  return (it, en) => (locale === "it" ? it : en);
}

export function clock(seconds: number) {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
export function localDate(date: string, lang: Language) {
  return new Intl.DateTimeFormat(lang, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(date));
}
export function localeName(locale: string, lang: Language) {
  try {
    // Match Create and normalize ICU differences between Node and WebKit.
    return languageName(locale, lang);
  } catch {
    return locale;
  }
}
export function art(edition: Edition) {
  const take = edition.recordings[0];
  return (
    edition.thumbnail ?? take?.cover ?? take?.scenes.find((s) => s.image)?.image
  );
}
export function takeLetter(index: number): string {
  const head = index >= 26 ? takeLetter(Math.floor(index / 26) - 1) : "";
  return head + String.fromCharCode(65 + (index % 26));
}
export function taskName(t: Translate, task: Task) {
  return {
    changed: t("File cambiati", "Files changed"),
    fixes: t("Correzioni", "Fixes"),
    choose: t("Scegli la take", "Choose a take"),
    native: t("Revisione madrelingua", "Native review"),
    question: t("Scelta di regia", "Shot decision"),
    lyrics: t("Rivedi il testo", "Review lyrics"),
    audio: t("Importa audio", "Import audio"),
    video: t("Rivedi il video", "Review video"),
    ready: t("Approvato", "Approved"),
    archive: t("Già caricato", "Uploaded"),
    project: t("Apri progetto", "Open project"),
    running: t("In lavorazione", "In progress"),
    failed: t("Da controllare", "Check project"),
  }[task];
}

export const muted = "text-(--fg-muted)";
export const field =
  "block w-full min-w-0 rounded-xl bg-(--surface-2) px-3 py-2.5 text-sm text-(--fg) outline-none placeholder:text-(--fg-muted) focus-visible:ring-2 focus-visible:ring-(--brand)";
export const focus =
  "outline-none focus-visible:ring-2 focus-visible:ring-(--brand) focus-visible:ring-inset";
export const inlineAction = `${focus} inline-flex min-h-9 items-center gap-1.5 rounded-lg text-sm font-medium hover:underline disabled:opacity-50 [&_svg]:size-4`;
export const hairline = "border-(--hairline)";
export const heading =
  "text-balance text-xl leading-tight font-semibold tracking-tight";
export function action(kind: "main" | "quiet" | "simple" | "white" = "quiet") {
  return cn(
    focus,
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4",
    {
      main: "bg-[color-mix(in_srgb,var(--brand),black_10%)] text-(--brand-ink) hover:bg-[color-mix(in_srgb,var(--brand),black_17%)]",
      quiet: "bg-(--surface-2) text-(--fg) hover:bg-(--surface-glass-hover)",
      simple: "text-(--fg-muted) hover:bg-(--surface-glass) hover:text-(--fg)",
      white: "bg-(--fg) text-(--bg) hover:opacity-90",
    }[kind],
  );
}

export function Action({
  kind,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { kind?: Parameters<typeof action>[0] }) {
  return (
    <button type={type} className={cn(action(kind), className)} {...props} />
  );
}

export function Caption({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p className={cn("text-sm leading-relaxed text-pretty", muted, className)}>
      {children}
    </p>
  );
}

export function Picker({
  label,
  children,
  value,
  onChange,
  className,
}: {
  label: string;
  children: ReactNode;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <label className={cn("relative flex min-w-0 items-center", className)}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          field,
          "cursor-pointer appearance-none truncate pr-9 font-medium",
        )}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-3 size-4"
      />
    </label>
  );
}

export function Artwork({
  url,
  className,
}: {
  url?: string;
  className: string;
}) {
  // Owner-signed or private streaming URLs must never go through an image optimizer.
  return url ? (
    <Image
      width={400}
      height={225}
      unoptimized
      src={url}
      alt=""
      draggable={false}
      loading="lazy"
      className={cn(className, "object-cover")}
    />
  ) : (
    <FileAudio2
      aria-hidden
      className={cn(className, "bg-(--surface-2) p-2 text-(--fg-muted)")}
    />
  );
}

export function CopyText({ value, label }: { value: string; label: string }) {
  const t = useText();
  const { copy, isCopied: copied } = useClipboard({
    announce: t("Copiato", "Copied"),
  });
  return (
    <IconButton
      label={copied ? t("Copiato", "Copied") : label}
      onClick={async () => {
        if (!(await copy(value))) {
          toast.error(
            t(
              "Seleziona il testo e copialo a mano.",
              "Select the text and copy it manually.",
            ),
          );
        }
      }}
    >
      {copied ? <Check /> : <Copy />}
    </IconButton>
  );
}

export function formatOf(take?: Recording) {
  const m = take?.metrics;
  if (!m?.width) return "";
  return m.width >= 3840 ? "4K" : `${Math.min(m.height, m.width)}p`;
}
