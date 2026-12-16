"use client";

import { cn } from "cn";
import {
  Check,
  CircleAlert,
  Headphones,
  MessageSquarePlus,
  Pause,
  Play,
  Search,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { captions } from "@/lib/production/captions";
import type { Line } from "@/lib/production/model";
import { usePlayer } from "@/store/player";
import { IconButton } from "../ui";
import { currentLine } from "./deck";
import { ImportAudio } from "./import-audio";
import { NoteForm } from "./notes";
import { ProjectActions, type ReviewProps } from "./review";
import {
  Action,
  Caption,
  CopyText,
  clock,
  field,
  focus,
  hairline,
  heading,
  inlineAction,
  muted,
  type Save,
  takeLetter,
  useText,
} from "./ui";

export function Draft(props: ReviewProps) {
  const { edition, review, save } = props;
  const t = useText();
  const original = review.lyrics ?? edition.lyrics;
  const [text, setText] = useState(original);
  const approved = review.lyricsApproved && text === original;
  const [editing, setEditing] = useState(!review.lyricsApproved);
  if (edition.source || review.linkedProject)
    return (
      <section className="grid gap-4">
        <ProjectActions {...props} />
        <p className="whitespace-pre-line wrap-anywhere">{original}</p>
      </section>
    );
  return (
    <section className="grid gap-4">
      <header className="flex items-center justify-between gap-3">
        <h3 className={heading}>
          {approved
            ? t("Testo approvato", "Lyrics approved")
            : t("Bozza del testo", "Lyric draft")}
        </h3>
        {text ? (
          <CopyText label={t("Copia testo", "Copy lyrics")} value={text} />
        ) : null}
      </header>
      {editing ? (
        <>
          <textarea
            className={cn(field, "min-h-64 resize-y leading-relaxed")}
            maxLength={14000}
            aria-label={t("Testo della canzone", "Song lyrics")}
            placeholder={t("Scrivi il testo qui.", "Write the lyrics here.")}
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={13}
          />
          <footer className="flex flex-wrap gap-2">
            <Action
              disabled={!text.trim() || text === original}
              onClick={() => save({ type: "lyrics", text, approve: false })}
            >
              {t("Salva bozza", "Save draft")}
            </Action>
            <Action
              kind="main"
              disabled={!text.trim()}
              onClick={async () => {
                const next = await save({
                  type: "lyrics",
                  text,
                  approve: true,
                });
                if (next) {
                  setText(text.trim());
                  setEditing(false);
                }
              }}
            >
              <Check />
              {t("Approva testo", "Approve lyrics")}
            </Action>
          </footer>
          <Caption className="text-xs">
            {t(
              "L’approvazione salva il testo sul PC. Nessuna generazione automatica.",
              "Approval saves the lyrics on this PC. It does not start generation.",
            )}
          </Caption>
        </>
      ) : (
        <>
          <details>
            <summary className={inlineAction}>
              {t("Leggi testo completo", "Read full lyrics")}
            </summary>
            <p className="whitespace-pre-line wrap-anywhere">{text}</p>
          </details>
          <Action onClick={() => setEditing(true)}>
            {t("Modifica testo", "Edit lyrics")}
          </Action>
          <ImportAudio {...props} />
        </>
      )}
    </section>
  );
}

function Samples({
  text,
  urls,
  line,
  chosen,
  save,
}: {
  text: string;
  urls: string[];
  line: string;
  chosen?: number;
  save: Save;
}) {
  const t = useText();
  const [index, setIndex] = useState(chosen ?? 0);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const audition = (i: number) => {
    const el = audio.current;
    if (!el) return;
    if (index === i && !el.paused) {
      el.pause();
      return;
    }
    const player = usePlayer.getState();
    if (player.playing) player.toggle();
    setIndex(i);
    if (el.getAttribute("src") !== urls[i]) el.setAttribute("src", urls[i]);
    el.play().catch((err) => {
      if (err.name !== "AbortError")
        toast.error(t("Campione non disponibile.", "Sample unavailable."));
    });
  };
  return (
    <section className="mt-2 grid gap-2 rounded-xl bg-(--surface-glass) p-3">
      <header className="flex flex-wrap items-center justify-between gap-1">
        <strong className="text-sm">{t("Campioni", "Samples")}</strong>
        <small className={cn(muted, "text-xs")}>
          {t("A è l’originale", "A is the original")}
        </small>
      </header>
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      >
        <track
          kind="captions"
          src={captions([{ text, start: 0, end: 120 }])}
          label={text}
        />
      </audio>
      <section className="flex flex-wrap gap-1.5">
        {urls.map((url, i) => (
          <button
            type="button"
            key={url}
            className={cn(
              focus,
              "inline-flex size-10 items-center justify-center gap-1 rounded-full bg-(--surface-2) text-xs font-medium hover:bg-(--surface-glass-hover)",
              i === index && "bg-(--fg) text-(--bg) hover:bg-(--fg)",
            )}
            aria-label={`${t("Campione", "Sample")} ${takeLetter(i)}`}
            aria-pressed={i === index}
            onClick={() => audition(i)}
          >
            {playing && index === i ? (
              <Pause className="size-3" />
            ) : (
              <Play className="size-3" />
            )}
            {takeLetter(i)}
          </button>
        ))}
      </section>
      {urls.length > 1 ? (
        <Action
          kind="quiet"
          disabled={index === chosen}
          onClick={() => save({ type: "sample", line, index })}
        >
          {index === chosen ? <Check /> : null}
          {index === chosen
            ? t("Preferito", "Preferred")
            : t("Preferisco", "I prefer")}{" "}
          {takeLetter(index)}
        </Action>
      ) : null}
      {chosen !== undefined && index !== chosen ? (
        <small className={muted}>
          {t("Preferenza salvata", "Saved preference")} · {takeLetter(chosen)}
        </small>
      ) : null}
      <Caption className="text-xs">
        {t("La scelta non modifica il master.", "The master stays unchanged.")}
      </Caption>
    </section>
  );
}

export function TimedLyrics({
  props,
  selected,
  onSelect,
}: {
  props: ReviewProps;
  selected?: string;
  onSelect: (line?: Line) => void;
}) {
  const t = useText();
  const { edition, review, deck, save } = props;
  const { take, time, seek } = deck;
  const list = useRef<HTMLOListElement>(null);
  const [query, setQuery] = useState("");
  const [samplesOnly, setSamplesOnly] = useState(false);
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [writing, setWriting] = useState("");
  const [follow, setFollow] = useState(true);
  const lines = take.lines;
  const current = lines[currentLine(lines, time)];
  const active = selected ?? current?.id;
  const samples = take === edition.recordings[0] ? (edition.samples ?? []) : [];
  useEffect(() => {
    if (!follow || !list.current || !active || writing) return;
    const container = list.current;
    const node = container.querySelector<HTMLElement>('[aria-current="true"]');
    if (!node) return;
    const offset =
      node.getBoundingClientRect().top - container.getBoundingClientRect().top;
    if (offset < 0 || offset + node.offsetHeight > container.clientHeight)
      container.scrollTop += offset - 24;
  }, [active, follow, writing]);
  if (!lines.length)
    return edition.lyrics ? (
      <article>
        <CopyText
          label={t("Copia testo", "Copy lyrics")}
          value={edition.lyrics}
        />
        <p className="mt-4 whitespace-pre-line">{edition.lyrics}</p>
      </article>
    ) : (
      <Caption>
        {t(
          "Nessun testo associato. Le battute del film sono in Scene.",
          "No lyrics attached. See Scenes for the film script.",
        )}
      </Caption>
    );
  const warnings = lines.filter((line) => line.wordOrderWarning).length;
  const filtered = lines.filter(
    (line) =>
      (!samplesOnly || samples.some((s) => s.line === line.id)) &&
      (!warningsOnly || line.wordOrderWarning) &&
      `${clock(line.start ?? 0)} ${line.section} ${line.text}`
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  return (
    <section className="grid gap-3">
      <header className="flex items-center gap-2">
        <label className="relative min-w-0 grow">
          <Search className={cn("absolute top-3 left-3 size-4", muted)} />
          <input
            type="search"
            className={cn(field, "pl-9")}
            aria-label={t("Cerca nel testo", "Find in lyrics")}
            placeholder={t("Parola o minuto", "Word or time")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <CopyText
          label={t("Copia testo", "Copy lyrics")}
          value={lines.map((l) => l.text).join("\n")}
        />
      </header>
      <section className="flex flex-wrap items-center justify-between gap-1">
        {warnings ? (
          <Action
            kind={warningsOnly ? "white" : "quiet"}
            className="min-h-9 px-3 text-xs"
            aria-pressed={warningsOnly}
            onClick={() => {
              setWarningsOnly(!warningsOnly);
              setSamplesOnly(false);
              setQuery("");
              onSelect();
            }}
          >
            <CircleAlert />
            {t("Tempi da verificare", "Check timing")} · {warnings}
          </Action>
        ) : null}
        {samples.length ? (
          <Action
            kind={samplesOnly ? "white" : "quiet"}
            className="min-h-9 px-3 text-xs"
            aria-pressed={samplesOnly}
            onClick={() => {
              setSamplesOnly(!samplesOnly);
              setWarningsOnly(false);
              setQuery("");
              onSelect();
            }}
          >
            <Headphones />
            {t("Campioni", "Samples")} · {samples.length}
          </Action>
        ) : null}
        <button
          type="button"
          className={cn(inlineAction, "text-xs")}
          aria-pressed={follow}
          onClick={() => {
            onSelect();
            setFollow(!follow);
          }}
        >
          {follow ? <Check /> : null}
          {t("Segui voce", "Follow voice")}
        </button>
      </section>
      {warningsOnly ? (
        <Caption className="text-xs">
          {t(
            "In queste righe una parola inizia prima di quella che la precede. Ascoltale per verificare la sincronizzazione.",
            "In these lines a word starts before the preceding word. Listen to check the timing.",
          )}
        </Caption>
      ) : null}
      <ol
        ref={list}
        onWheel={() => setFollow(false)}
        onTouchMove={() => setFollow(false)}
        className="max-h-[50dvh] min-h-44 overflow-y-auto overscroll-contain pr-1 scrollbar-thin"
      >
        {filtered.map((line) => {
          const sample = samples.find((s) => s.line === line.id);
          const isCurrent = active === line.id;
          return (
            <li
              key={line.id}
              aria-current={isCurrent ? "true" : undefined}
              className={cn("border-b py-1", hairline)}
            >
              <section
                className={cn(
                  "flex items-center gap-1 rounded-lg",
                  isCurrent && "bg-(--surface-glass-hover)",
                )}
              >
                <button
                  type="button"
                  className={cn(
                    focus,
                    "flex min-h-11 flex-1 items-baseline gap-2 rounded-lg p-2 text-left text-sm hover:bg-(--surface-glass)",
                  )}
                  onClick={() => {
                    onSelect();
                    setWriting("");
                    seek(line.start ?? 0, true);
                  }}
                >
                  <time
                    className={cn(
                      "font-mono text-xs",
                      isCurrent ? "text-(--fg)" : muted,
                    )}
                  >
                    {clock(line.start ?? 0)}
                  </time>
                  <bdi
                    className={cn(
                      "min-w-0 flex-1 wrap-anywhere",
                      isCurrent ? "font-semibold" : "font-normal",
                    )}
                  >
                    {line.text}
                  </bdi>
                  {line.wordOrderWarning ? (
                    <CircleAlert
                      aria-label={t("Verifica i tempi", "Check timing")}
                      className="size-4 shrink-0 text-(--warning)"
                    />
                  ) : null}
                </button>
                {sample ? (
                  <IconButton
                    className="bg-transparent"
                    label={t("Ascolta campioni", "Listen to samples")}
                    active={selected === line.id}
                    onClick={() => {
                      setWriting("");
                      onSelect(selected === line.id ? undefined : line);
                    }}
                  >
                    <Headphones />
                  </IconButton>
                ) : null}
                {!edition.source ? (
                  <IconButton
                    className="bg-transparent"
                    label={`${t("Correggi riga", "Mark line")} ${clock(line.start ?? 0)}`}
                    onClick={() => {
                      deck.el.current?.pause();
                      setWriting(line.id);
                      onSelect(line);
                    }}
                  >
                    <MessageSquarePlus />
                  </IconButton>
                ) : null}
              </section>
              {writing === line.id ? (
                <NoteForm
                  mark={{
                    target: "voice",
                    anchor: line.id,
                    quote: line.text,
                    time: line.start,
                  }}
                  recording={take.id}
                  save={save}
                  cancel={() => {
                    setWriting("");
                    onSelect();
                  }}
                />
              ) : sample && (samplesOnly || selected === line.id) ? (
                <Samples
                  text={line.text}
                  urls={sample.urls}
                  line={line.id}
                  chosen={review.samples[line.id]}
                  save={save}
                />
              ) : null}
            </li>
          );
        })}
        {!filtered.length ? (
          <li className={cn("py-6 text-center", muted)}>
            {t("Nessuna riga corrisponde.", "No matching line.")}
          </li>
        ) : null}
      </ol>
      {!edition.source ? (
        <Caption className="text-xs">
          {t(
            "Premi un verso per ascoltarlo. Con il fumetto puoi correggere voce o testo a video.",
            "Play any line or use the speech bubble to flag the voice or on-screen text.",
          )}
        </Caption>
      ) : null}
    </section>
  );
}
