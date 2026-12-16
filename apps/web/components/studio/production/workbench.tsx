"use client";

import { cn } from "cn";
import {
  ArrowRight,
  ChevronRight,
  Clapperboard,
  FileText,
  FolderOpen,
  Music2,
  Plus,
  RefreshCw,
} from "lucide-react";
import Image from "next/image";
import { useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import type { Line, Review, Scene } from "@/lib/production/model";
import { Screen, useDeck } from "./deck";
import type { Entry } from "./library";
import { Draft, TimedLyrics } from "./lyrics";
import { Release } from "./release";
import { ReviewPanel, type ReviewProps } from "./review";
import { Shots } from "./scenes";
import {
  Action,
  Caption,
  CopyText,
  focus,
  hairline,
  heading,
  inlineAction,
  localeName,
  muted,
  type Panel,
  type Save,
  taskName,
  useText,
} from "./ui";

function tabsFor(props: ReviewProps, t: ReturnType<typeof useText>) {
  const count = props.review.notes.filter((n) => !n.done).length;
  const tabs: [Panel, string][] = [
    ["review", t("Revisione", "Review") + (count ? ` (${count})` : "")],
  ];
  if (props.deck.take?.lines.length || !props.deck.take || props.edition.lyrics)
    tabs.push(["lyrics", t("Testo", "Lyrics")]);
  if (props.deck.take?.scenes.length)
    tabs.push(["scenes", t("Scene", "Scenes")]);
  tabs.push(["release", t("Uscita", "Release")]);
  return tabs;
}
function Info({ entry, create }: { entry: Entry; create?: () => void }) {
  const { edition, family } = entry;
  const t = useText();
  return (
    <section className={cn("mt-4 grid gap-2 border-t pt-4", hairline)}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <FolderOpen className="size-4" />
          {family.title}
        </h3>
        {create ? (
          <button type="button" className={inlineAction} onClick={create}>
            <Plus />
            {t("Nuova versione", "New version")}
          </button>
        ) : null}
      </header>
      {edition.concept || family.concept ? (
        <Caption>{edition.concept || family.concept}</Caption>
      ) : null}
      {edition.style ? (
        <details>
          <summary className={cn(inlineAction, "cursor-pointer")}>
            {t("Stile musicale", "Music style")}
            <ChevronRight />
          </summary>
          <section className="flex items-start gap-3">
            <Caption className="grow whitespace-pre-line">
              {edition.style}
            </Caption>
            <CopyText
              value={edition.style}
              label={t("Copia stile", "Copy style")}
            />
          </section>
        </details>
      ) : null}
    </section>
  );
}

export function Workbench({
  entry,
  review,
  save,
  isSaving,
  create,
  next,
  projects,
}: {
  entry: Entry;
  review: Review;
  save: Save;
  isSaving: boolean;
  create?: () => void;
  next?: () => void;
  projects: Entry[];
}) {
  const t = useText();
  const lang = useLocale();
  const { edition } = entry;
  const deck = useDeck(edition, review);
  const { take } = deck;
  const [panel, setPanel] = useState<Panel>(
    take || edition.source ? "review" : "lyrics",
  );
  const [line, setLine] = useState<string>();
  const [scene, setScene] = useState<string>();
  const inspector = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const open = (value: Panel) => {
    setPanel(value);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  const show = (value: Panel) => {
    open(value);
    requestAnimationFrame(() => {
      if (
        (inspector.current?.getBoundingClientRect().top ?? 0) >
        window.innerHeight * 0.55
      )
        inspector.current?.scrollIntoView({ block: "start" });
    });
  };
  const inspectLine = (line: Line) => {
    setLine(line.id);
    show("lyrics");
  };
  const inspectShot = (s: Scene) => {
    deck.seek(s.time);
    setScene(s.id);
    show("scenes");
  };
  const props: ReviewProps = { edition, review, save, deck, open };
  const tabs = tabsFor(props, t);
  const active = tabs.some(([id]) => id === panel) ? panel : "review";
  const canEdit = entry.task !== "changed";
  const canLink =
    review.lyricsApproved &&
    !review.linkedProject &&
    !edition.recordings.length &&
    !edition.source;
  return (
    <article className="grid min-w-0 items-start gap-5 pt-5 @4xl:grid-cols-[minmax(0,1.8fr)_minmax(21rem,1fr)] @5xl:gap-7 @7xl:gap-10 @7xl:pt-7">
      <section className="min-w-0">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <hgroup className="min-w-0 flex-1 basis-40">
            <h2 className="text-2xl leading-tight font-semibold tracking-tight text-balance wrap-anywhere @2xl:text-3xl @6xl:text-4xl">
              {edition.title}
            </h2>
            <p
              className={cn(
                "mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm",
                muted,
              )}
            >
              <bdi>{localeName(edition.locale, lang)}</bdi>
              {edition.template ? (
                <>
                  <i aria-hidden>·</i>
                  {edition.template}
                </>
              ) : null}
              {take?.lines.length ? (
                <small className="hidden text-sm @xl:inline">
                  · {take.lines.length} {t("righe", "lines")}
                </small>
              ) : null}
            </p>
          </hgroup>
          {edition.recordings.length > 1 ? (
            <fieldset className="flex shrink-0 flex-wrap gap-1 rounded-full bg-(--surface-2) p-1">
              <legend className="sr-only">
                {t("Ascolta una take", "Audition take")}
              </legend>
              {edition.recordings.map((r) => (
                <button
                  type="button"
                  key={r.id}
                  aria-pressed={r.id === take.id}
                  aria-label={`${t("Ascolta", "Play")} take ${r.title}`}
                  className={cn(
                    focus,
                    "inline-flex h-9 min-w-10 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors",
                    r.id === take.id
                      ? "bg-(--fg) text-(--bg)"
                      : "text-(--fg-muted) hover:text-(--fg)",
                  )}
                  onClick={() => {
                    deck.switchTake(r.id);
                    setLine(undefined);
                    setScene(undefined);
                  }}
                >
                  <b className="hidden font-medium @xl:inline">Take</b>
                  {r.title}
                </button>
              ))}
            </fieldset>
          ) : null}
        </header>
        {take ? (
          <Screen deck={deck} title={edition.title} onLine={inspectLine} />
        ) : (
          <section className="grid gap-3 rounded-2xl bg-(--surface-glass) p-5 @xl:p-7">
            <FileText className="size-7 text-(--fg-muted)" />
            <h3 className={heading}>{t("Idea del brano", "Song concept")}</h3>
            <p className="max-w-prose whitespace-pre-line wrap-anywhere">
              {edition.concept || entry.family.concept || edition.title}
            </p>
            {edition.style ? <Caption>{edition.style}</Caption> : null}
            {create ? (
              <button type="button" className={inlineAction} onClick={create}>
                <Plus />
                {t("Nuova versione", "New version")}
              </button>
            ) : null}
          </section>
        )}
        {take?.scenes.length ? (
          <section className="mt-5 hidden @4xl:block">
            <header className="mb-2 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-medium">
                <Clapperboard className="size-4" />
                {edition.questions.length || take.motion || take.story
                  ? t("Scene", "Shots")
                  : t("Fotogrammi", "Frames")}{" "}
                · {take.scenes.length}
              </h3>
              <button
                type="button"
                className={cn(inlineAction, muted)}
                onClick={() => show("scenes")}
              >
                {t("Vedi tutti", "View all")}
                <ArrowRight />
              </button>
            </header>
            <ol className="grid grid-cols-6 gap-2">
              {take.scenes
                .filter(
                  (_, i) =>
                    i % Math.max(1, Math.floor(take.scenes.length / 6)) === 0,
                )
                .slice(0, 6)
                .map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      className={cn(
                        focus,
                        "block aspect-video w-full overflow-hidden rounded-lg opacity-85 transition-opacity hover:opacity-100",
                      )}
                      onClick={() => inspectShot(s)}
                      aria-label={`${t("Apri scena", "Open shot")} ${s.time.toFixed(1)} s`}
                    >
                      {s.image ? (
                        <Image
                          width={400}
                          height={225}
                          unoptimized
                          src={s.image}
                          alt=""
                          className="size-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <Music2 className="size-5" />
                      )}
                    </button>
                  </li>
                ))}
            </ol>
          </section>
        ) : null}
        {take ? (
          <footer className="hidden @4xl:block">
            <Info entry={entry} create={create} />
          </footer>
        ) : null}
      </section>
      <aside
        ref={inspector}
        className="min-w-0 scroll-mt-4 @4xl:sticky @4xl:top-4"
      >
        <nav
          aria-label={t("Strumenti della versione", "Edition tools")}
          className={cn(
            "flex items-center justify-between gap-2 overflow-x-auto border-b",
            hairline,
          )}
        >
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={active === id}
              className={cn(
                focus,
                "min-h-12 shrink-0 border-b-2 px-0.5 text-sm font-medium whitespace-nowrap transition-colors",
                active === id
                  ? "border-(--brand) text-(--fg)"
                  : "border-transparent text-(--fg-muted) hover:text-(--fg)",
              )}
              onClick={() => {
                if (id === "scenes" && take?.motion)
                  setScene(
                    take.scenes.find(
                      (s) =>
                        deck.time >= (s.start ?? 0) && deck.time < (s.end ?? 0),
                    )?.id,
                  );
                open(id);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        <section
          ref={scroller}
          className="min-w-0 pt-5 @4xl:max-h-[calc(100dvh-6rem)] @4xl:overflow-y-auto @4xl:pr-2 @4xl:pb-4 @4xl:scrollbar-thin"
        >
          <fieldset
            disabled={isSaving}
            aria-busy={isSaving}
            className="min-w-0 disabled:opacity-70"
          >
            <legend className="sr-only">{taskName(t, entry.task)}</legend>
            {!canEdit ? (
              <section className="grid gap-3">
                <h3 className={heading}>
                  {t("Le sorgenti sono cambiate", "Source files changed")}
                </h3>
                <Caption>
                  {t(
                    "Controlla i nuovi file. Riaprendo la scheda manterrai note e provenienza. Le preferenze e le conferme precedenti resteranno nella cronologia locale.",
                    "Check the new files. Reopening retains notes and provenance. Old selections and approvals remain in local history.",
                  )}
                </Caption>
                <Action kind="main" onClick={() => save({ type: "rebase" })}>
                  <RefreshCw />
                  {t("Riapri revisione", "Reopen review")}
                </Action>
              </section>
            ) : active === "review" ? (
              <ReviewPanel {...props} />
            ) : active === "lyrics" ? (
              take ? (
                <TimedLyrics
                  key={take.id}
                  props={props}
                  selected={line}
                  onSelect={(l) => setLine(l?.id)}
                />
              ) : (
                <Draft {...props} />
              )
            ) : active === "scenes" ? (
              <Shots
                key={take.id}
                props={props}
                selected={scene}
                onLine={(id) => {
                  setLine(id);
                  open("lyrics");
                }}
                onSelect={(s) => setScene(s.id)}
              />
            ) : (
              <Release key={take?.id} {...props} />
            )}
            {canEdit && canLink && projects.length ? (
              <details className="mt-4">
                <summary className={cn(inlineAction, "cursor-pointer")}>
                  {t("Collega dalla Libreria", "Link from Library")}
                </summary>
                <ul>
                  {projects.map((p) => (
                    <li key={p.edition.id}>
                      <button
                        type="button"
                        className={inlineAction}
                        onClick={() =>
                          p.edition.source &&
                          save({
                            type: "link",
                            project: p.edition.source.projectId,
                          })
                        }
                      >
                        {p.edition.title} · {p.edition.locale}
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </fieldset>
          {next ? (
            <button
              type="button"
              className={cn(inlineAction, "mt-4 w-full justify-end", muted)}
              onClick={next}
            >
              {t("Prossima decisione", "Next decision")}
              <ArrowRight />
            </button>
          ) : null}
        </section>
      </aside>
      {take ? (
        <footer className="min-w-0 @4xl:hidden">
          <Info entry={entry} create={create} />
        </footer>
      ) : null}
    </article>
  );
}
