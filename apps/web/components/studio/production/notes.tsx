"use client";

import { cn } from "cn";
import { Check, CornerUpLeft, MessageSquarePlus } from "lucide-react";
import { useState } from "react";
import type { Annotation, Edition, Review } from "@/lib/production/model";
import type { Deck } from "./deck";
import {
  Action,
  clock,
  field,
  hairline,
  inlineAction,
  muted,
  type Save,
  type Translate,
  useText,
} from "./ui";

export type Mark = {
  target: Annotation["target"];
  anchor?: string;
  quote: string;
  time?: number;
};
const targetName = (t: Translate, target: Annotation["target"]) =>
  ({
    voice: t("Voce", "Voice"),
    screen: t("Testo a video", "On-screen text"),
    scene: t("Scena", "Shot"),
    general: t("Nota", "Note"),
  })[target];

export function NoteForm({
  mark,
  save,
  cancel,
  recording,
}: {
  mark: Mark;
  save: Save;
  cancel: () => void;
  recording?: string;
}) {
  const t = useText();
  const [text, setText] = useState("");
  const [target, setTarget] = useState(mark.target);
  return (
    <form
      className="grid gap-3 rounded-xl bg-(--surface-glass) p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (
          await save({
            type: "annotate",
            recording,
            target,
            anchor: mark.anchor,
            time: mark.time,
            text,
          })
        )
          cancel();
      }}
    >
      <blockquote className="text-sm font-medium wrap-anywhere">
        {mark.time !== undefined ? (
          <time className={cn(muted, "mr-2 font-mono text-xs")}>
            {clock(mark.time)}
          </time>
        ) : null}
        {mark.quote}
      </blockquote>
      {target === "voice" || target === "screen" ? (
        <fieldset className="flex flex-wrap gap-2">
          {(["voice", "screen"] as const).map((item) => (
            <Action
              key={item}
              kind={target === item ? "white" : "quiet"}
              className="min-h-9 px-3 text-xs"
              aria-pressed={item === target}
              onClick={() => setTarget(item)}
            >
              {targetName(t, item)}
            </Action>
          ))}
        </fieldset>
      ) : null}
      <textarea
        className={field}
        rows={3}
        value={text}
        required
        maxLength={1500}
        onChange={(event) => setText(event.target.value)}
        aria-label={t("Correzione", "Correction")}
        placeholder={
          target === "voice"
            ? t("Cosa deve cantare la voce?", "What should the voice sing?")
            : target === "screen"
              ? t(
                  "Cosa deve comparire a video?",
                  "What should appear on screen?",
                )
              : t("Cosa vuoi cambiare?", "What would you like to change?")
        }
      />
      <footer className="flex flex-wrap justify-end gap-2">
        <Action kind="simple" onClick={cancel}>
          {t("Annulla", "Cancel")}
        </Action>
        <Action type="submit" kind="main" disabled={!text.trim()}>
          {t("Salva nota", "Save note")}
        </Action>
      </footer>
    </form>
  );
}

export function Notes({
  edition,
  review,
  deck,
  save,
}: {
  edition: Edition;
  review: Review;
  deck: Deck;
  save: Save;
}) {
  const t = useText();
  const [show, setShow] = useState(false);
  const [writing, setWriting] = useState(false);
  const archived = review.notes.filter((n) => n.done);
  const notes = review.notes
    .filter((n) => !n.done)
    .concat(show ? archived : []);
  return (
    <section className={cn("mt-4 grid gap-2 border-t pt-4", hairline)}>
      <header className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-semibold">
          {t("Note", "Notes")} {review.notes.length - archived.length || ""}
        </h3>
        {!writing ? (
          <button
            type="button"
            className={inlineAction}
            onClick={() => setWriting(true)}
          >
            <MessageSquarePlus />
            {t("Aggiungi", "Add")}
          </button>
        ) : null}
      </header>
      {writing ? (
        <NoteForm
          mark={{
            target: "general",
            quote: edition.title,
            time: deck.take?.metrics ? deck.time : undefined,
          }}
          save={save}
          cancel={() => setWriting(false)}
          recording={deck.take?.id}
        />
      ) : null}
      {notes.length ? (
        <ol className="grid gap-3">
          {notes.map((n) => {
            const take = edition.recordings.find((r) => r.id === n.recording);
            const anchor =
              n.target === "scene"
                ? take?.scenes.find((s) => s.id === n.anchor)
                : take?.lines.find((l) => l.id === n.anchor);
            const time = anchor
              ? "start" in anchor
                ? anchor.start
                : "time" in anchor
                  ? anchor.time
                  : undefined
              : n.time;
            return (
              <li
                key={n.id}
                className={cn(
                  "rounded-xl bg-(--surface-glass) p-3 text-sm wrap-anywhere",
                  n.done && muted,
                )}
              >
                <header
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-1 text-xs",
                    muted,
                  )}
                >
                  <strong className="font-medium">
                    {targetName(t, n.target)}
                    {take && edition.recordings.length > 1
                      ? ` · ${take.title}`
                      : ""}
                  </strong>
                  {take && time !== undefined && (!n.anchor || anchor) ? (
                    <button
                      type="button"
                      onClick={() => deck.switchTake(take.id, time)}
                      className={cn(
                        inlineAction,
                        "font-mono text-xs underline",
                      )}
                    >
                      {clock(time)}
                    </button>
                  ) : null}
                </header>
                {n.target !== "general" ? (
                  <blockquote className={cn("mb-1", muted)}>
                    “{n.quote}”
                  </blockquote>
                ) : null}
                <p className="whitespace-pre-line">{n.text}</p>
                <button
                  type="button"
                  className={inlineAction}
                  onClick={() =>
                    save({ type: "resolve", id: n.id, done: !n.done })
                  }
                >
                  {n.done ? <CornerUpLeft /> : <Check />}
                  {n.done ? t("Riapri", "Reopen") : t("Risolta", "Resolve")}
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
      {archived.length ? (
        <button
          type="button"
          className={cn(inlineAction, muted)}
          onClick={() => setShow(!show)}
        >
          {show
            ? t("Nascondi risolte", "Hide resolved")
            : `${t("Vedi risolte", "Show resolved")} (${archived.length})`}
        </button>
      ) : null}
    </section>
  );
}
