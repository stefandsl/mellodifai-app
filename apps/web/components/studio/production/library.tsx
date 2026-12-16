"use client";

import { useMediaQuery } from "@astryxdesign/core/hooks";
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type Edition,
  type Family,
  type Idea,
  pending,
  type Task,
} from "@/lib/production/model";
import { IconButton } from "../ui";
import {
  Action,
  Artwork,
  art,
  field,
  focus,
  hairline,
  inlineAction,
  localeName,
  muted,
  Picker,
  taskName,
  useText,
} from "./ui";

export type Entry = { family: Family; edition: Edition; task: Task };
export function VersionRail({
  entries,
  selected,
  select,
  browse,
}: {
  entries: Entry[];
  selected: string;
  select: (entry: Entry) => void;
  browse: () => void;
}) {
  const t = useText();
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)", true);
  const strip = useRef<HTMLUListElement>(null);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);
  useEffect(() => {
    const list = strip.current;
    if (!list) return;
    const position = entries.findIndex(
      (entry) => entry.edition.id === selected,
    );
    const active = list.children.item(position) as HTMLElement | null;
    const revealActive = () => {
      if (!active) return;
      const offset =
        active.getBoundingClientRect().left - list.getBoundingClientRect().left;
      if (offset < 0 || offset + active.offsetWidth > list.clientWidth)
        list.scrollLeft += offset;
    };
    const measure = () => {
      setLeft(list.scrollLeft > 1);
      setRight(list.scrollLeft + list.clientWidth < list.scrollWidth - 1);
    };
    const layout = () => {
      revealActive();
      measure();
    };
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(list);
    list.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", measure);
    };
  }, [selected, entries]);
  const move = (direction: number) =>
    strip.current?.scrollBy({
      left: direction * strip.current.clientWidth * 0.8,
      behavior: reduceMotion ? "instant" : "smooth",
    });
  return (
    <nav
      aria-label={t("Versioni", "Versions")}
      className={cn("flex items-center gap-2 border-b pb-4", hairline)}
    >
      <ul
        ref={strip}
        className={cn(
          "flex min-w-0 flex-1 snap-x gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none]",
          right && "mask-r-from-90% mask-r-to-100%",
        )}
      >
        {entries.map((entry) => {
          const active = entry.edition.id === selected;
          return (
            <li
              key={entry.edition.id}
              className="w-44 shrink-0 snap-start @xl:w-48 @6xl:w-52"
            >
              <button
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => select(entry)}
                title={`${entry.edition.title} · ${taskName(t, entry.task)}`}
                className={cn(
                  focus,
                  "flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition-colors",
                  active
                    ? "bg-(--surface-glass-hover) ring-1 ring-(--brand) ring-inset"
                    : "hover:bg-(--surface-glass)",
                )}
              >
                <Artwork
                  url={art(entry.edition)}
                  className="size-11 shrink-0 rounded-lg"
                />
                <strong className="min-w-0 flex-1 font-medium">
                  <small
                    className={cn(
                      "mb-0.5 flex items-center gap-1.5 truncate text-xs",
                      muted,
                    )}
                  >
                    {entry.edition.locale}
                    {pending(entry.task) ? (
                      <i
                        className="size-1.5 shrink-0 rounded-full bg-(--brand)"
                        aria-hidden
                      />
                    ) : null}
                  </small>
                  <bdi className="block truncate text-sm">
                    {entry.edition.title}
                  </bdi>
                </strong>
              </button>
            </li>
          );
        })}
      </ul>
      <aside className="flex shrink-0 items-center gap-1">
        {left || right ? (
          <>
            <IconButton
              label={t("Scorri indietro", "Scroll back")}
              className="hidden disabled:opacity-40 @xl:inline-flex"
              disabled={!left}
              onClick={() => move(-1)}
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              label={t("Scorri avanti", "Scroll forward")}
              className="hidden disabled:opacity-40 @xl:inline-flex"
              disabled={!right}
              onClick={() => move(1)}
            >
              <ChevronRight />
            </IconButton>
          </>
        ) : null}
        <IconButton
          label={t("Cerca fra tutte le versioni", "Search all versions")}
          onClick={browse}
          className="size-10 bg-transparent hover:bg-(--surface-2)"
        >
          <Search />
        </IconButton>
      </aside>
    </nav>
  );
}

export function Browse({
  entries,
  select,
  close,
  selected,
}: {
  entries: Entry[];
  select: (entry: Entry) => void;
  close: () => void;
  selected: string;
}) {
  const t = useText();
  const lang = useLocale();
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(false);
  const shown = entries.filter(
    (e) =>
      (!only || pending(e.task)) &&
      [
        e.edition.title,
        e.family.title,
        e.edition.locale,
        localeName(e.edition.locale, lang),
        e.edition.region,
        taskName(t, e.task),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        closeLabel={t("Chiudi", "Close")}
        className="max-h-[90dvh] grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden bg-(--surface-1) p-5 text-(--fg) sm:max-w-xl"
      >
        <DialogTitle>{t("Tutte le versioni", "All versions")}</DialogTitle>
        <section className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={cn(field, "min-w-40 flex-1")}
            aria-label={t("Cerca versioni", "Search versions")}
            placeholder={t(
              "Titolo, lingua o paese",
              "Title, language or country",
            )}
          />
          <Action
            kind={only ? "white" : "quiet"}
            aria-pressed={only}
            onClick={() => setOnly(!only)}
          >
            {t("Da decidere", "Needs review")}
          </Action>
        </section>
        <ul className="min-h-0 overflow-y-auto scrollbar-thin">
          {shown.map((entry) => (
            <li key={entry.edition.id}>
              <button
                type="button"
                aria-current={
                  entry.edition.id === selected ? "true" : undefined
                }
                className={cn(
                  focus,
                  "flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-(--surface-glass)",
                )}
                onClick={() => {
                  select(entry);
                  close();
                }}
              >
                <Artwork
                  url={art(entry.edition)}
                  className="size-12 shrink-0 rounded-lg"
                />
                <strong className="min-w-0 grow truncate text-sm font-medium">
                  {entry.edition.title}
                  <small className={cn("block truncate text-xs", muted)}>
                    {entry.edition.locale} · {entry.family.title}
                  </small>
                </strong>
                <small className={cn("max-w-1/3 text-right text-xs", muted)}>
                  {taskName(t, entry.task)}
                </small>
                <ArrowRight className="size-4 shrink-0" />
              </button>
            </li>
          ))}
          {!shown.length ? (
            <li className={cn("p-3 text-center", muted)}>
              {t("Nessuna versione trovata.", "No matching versions.")}
            </li>
          ) : null}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function IdeaForm({
  families,
  group,
  seed,
  close,
  onSave,
  isSaving,
}: {
  families: Family[];
  group?: string;
  seed: string;
  close: () => void;
  onSave: (idea: Idea) => void;
  isSaving: boolean;
}) {
  const t = useText();
  const [family, setFamily] = useState(group ?? "");
  const [title, setTitle] = useState("");
  const [concept, setConcept] = useState(seed);
  const [locale, setLocale] = useState("it-IT");
  const [lyrics, setLyrics] = useState("");
  const isValid = /^[a-z]{2}(?:-[A-Z]{2})?$/u.test(locale.trim());
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSaving) close();
      }}
    >
      <DialogContent
        closeLabel={t("Chiudi", "Close")}
        className="max-h-[90dvh] overflow-y-auto bg-(--surface-1) p-6 text-(--fg) sm:max-w-lg"
      >
        <DialogTitle>
          {family
            ? t("Nuova versione", "New version")
            : t("Nuova idea", "New idea")}
        </DialogTitle>
        <DialogDescription className={muted}>
          {t(
            "La bozza resta sul PC. Nessun credito verrà usato.",
            "The draft stays on your PC. No credits will be used.",
          )}
        </DialogDescription>
        <form
          className="grid min-w-0 gap-4 [&_input]:mt-1.5 [&_textarea]:mt-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!isSaving && isValid)
              onSave({
                family: family || undefined,
                title,
                locale: locale.trim(),
                concept,
                lyrics,
              });
          }}
        >
          <Picker
            label={t("Famiglia", "Song family")}
            value={family}
            onChange={setFamily}
          >
            <option value="">
              {t("Crea una nuova famiglia", "Create a new family")}
            </option>
            {families.map((f) => (
              <option key={f.id} value={f.id}>
                {f.title}
              </option>
            ))}
          </Picker>
          <label>
            {t("Titolo provvisorio", "Working title")}
            <input
              className={field}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={100}
            />
          </label>
          <label>
            {t("Lingua e paese", "Language and country")}
            <input
              className={field}
              required
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              maxLength={5}
              aria-invalid={!isValid}
              list="studio-locales"
              placeholder="it-IT"
            />
            <datalist id="studio-locales">
              {[
                "it-IT",
                "en-AU",
                "en-GB",
                "en-US",
                "ro-RO",
                "ru-RU",
                "ja-JP",
                "de-DE",
                "fr-FR",
                "pt-BR",
                "es-ES",
                "ko-KR",
                "zh-CN",
                "hi-IN",
                "sq-AL",
              ].map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
            {!isValid ? (
              <small className="text-(--warning)">
                {t(
                  "Usa un codice come it-IT oppure en.",
                  "Use a code like it-IT or en.",
                )}
              </small>
            ) : null}
          </label>
          <label>
            {t("Cosa vuoi raccontare?", "What is the story?")}
            <textarea
              className={field}
              required
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              rows={3}
              maxLength={1500}
            />
          </label>
          <label>
            {t("Testo (facoltativo)", "Lyrics (optional)")}
            <textarea
              className={field}
              value={lyrics}
              onChange={(e) => setLyrics(e.target.value)}
              rows={3}
              maxLength={5000}
            />
          </label>
          <footer className="flex flex-wrap justify-between gap-2">
            <button
              type="button"
              className={inlineAction}
              disabled={isSaving}
              onClick={close}
            >
              <ArrowLeft />
              {t("Annulla", "Cancel")}
            </button>
            <Action
              type="submit"
              kind="main"
              disabled={
                isSaving || !title.trim() || !concept.trim() || !isValid
              }
            >
              <Plus />
              {t("Salva bozza", "Save draft")}
            </Action>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
