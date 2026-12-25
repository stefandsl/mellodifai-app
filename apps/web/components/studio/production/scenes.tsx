"use client";

import { cn } from "cn";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  MessageSquarePlus,
  Play,
} from "lucide-react";
import Image from "next/image";
import { useMemo, useState } from "react";
import type { Question, Scene } from "@/lib/production/model";
import { sceneSheet } from "@/lib/production/scene-sheet";
import { IconButton } from "../ui";
import { NoteForm } from "./notes";
import { LocalRender } from "./render";
import type { ReviewProps } from "./review";
import {
  Action,
  Artwork,
  Caption,
  CopyText,
  clock,
  focus,
  hairline,
  heading,
  inlineAction,
  muted,
  Picker,
  useText,
} from "./ui";

function Ask({ question, props }: { question: Question; props: ReviewProps }) {
  const t = useText();
  const { review, save } = props;
  return (
    <section className="mt-4 grid gap-2">
      <h3 className="text-base leading-snug font-semibold">
        {question.prompt}
      </h3>
      <ul className="grid gap-2">
        {question.options.map((option) => {
          const chosen = review.answers[question.id] === option.id;
          return (
            <li
              key={option.id}
              className={cn(
                "rounded-xl p-3",
                chosen
                  ? "bg-(--surface-glass-hover) ring-1 ring-(--fg-muted) ring-inset"
                  : "bg-(--surface-glass)",
              )}
            >
              <header className="flex items-start justify-between gap-2">
                <strong className="text-sm font-semibold">
                  {option.label}
                </strong>
                {option.recommended ? (
                  <small className="text-xs font-medium text-(--success)">
                    {t("Consigliata", "Suggested")}
                  </small>
                ) : null}
              </header>
              {option.note ? (
                <Caption className="mt-2 text-xs">{option.note}</Caption>
              ) : null}
              <button
                type="button"
                className={cn(inlineAction, "mt-1 text-xs")}
                aria-pressed={chosen}
                onClick={() =>
                  !chosen &&
                  save({
                    type: "answer",
                    question: question.id,
                    value: option.id,
                  })
                }
              >
                {chosen ? <Check /> : null}
                {chosen
                  ? t("Preferenza salvata", "Preference saved")
                  : t("Preferisco questa", "I prefer this")}
              </button>
            </li>
          );
        })}
      </ul>
      <Caption className="text-xs">
        {t(
          "Questi sono i costi indicati nella scheda originale. La preferenza non ordina il lavoro e non autorizza spese.",
          "Costs are from the original shot list. A preference does not order work or authorize payment.",
        )}
      </Caption>
    </section>
  );
}

export function SceneGrid({
  scenes,
  current,
  offset,
  select,
}: {
  scenes: Scene[];
  current?: string;
  offset: number;
  select: (s: Scene) => void;
}) {
  const t = useText();
  return (
    <ol className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto overscroll-contain pr-1 scrollbar-thin">
      {scenes.map((scene, index) => (
        <li key={scene.id}>
          <button
            type="button"
            className={cn(
              focus,
              "group relative grid w-full gap-1 overflow-hidden rounded-lg p-1 text-xs",
              current === scene.id
                ? "bg-(--surface-glass-hover) ring-1 ring-(--brand) ring-inset"
                : "hover:bg-(--surface-glass)",
            )}
            aria-current={current === scene.id ? "true" : undefined}
            aria-label={`${t("Scena", "Shot")} ${offset + index + 1} · ${clock(scene.time)}`}
            onClick={() => select(scene)}
          >
            <Artwork
              url={scene.image}
              className="aspect-video w-full rounded-md"
            />
            <time className="font-mono">{clock(scene.time)}</time>
          </button>
        </li>
      ))}
    </ol>
  );
}

export function Shots({
  props,
  selected,
  onLine,
  onSelect,
}: {
  props: ReviewProps;
  selected?: string;
  onLine: (id: string) => void;
  onSelect: (s: Scene) => void;
}) {
  const t = useText();
  const { edition, review, deck, save } = props;
  const { take } = deck;
  const scenes = take.scenes;
  const sheet = useMemo(
    () =>
      take.story || take.motion
        ? JSON.stringify(sceneSheet(take.scenes), null, 2)
        : undefined,
    [take],
  );
  const [writing, setWriting] = useState(false);
  const open = edition.questions.filter((q) => !review.answers[q.id]);
  const [questionId, choose] = useState(
    open[0]?.id ?? edition.questions[0]?.id,
  );
  const question = edition.questions.find((q) => q.id === questionId);
  const index = Math.max(
    0,
    scenes.findIndex((s) => s.id === (selected ?? question?.scene)),
  );
  const scene = scenes[index];
  const pages = Math.ceil(scenes.length / 12);
  const page = Math.floor(index / 12);
  const activeQuestion =
    question && (!question.scene || scene?.id === question.scene)
      ? question
      : edition.questions.find((q) => q.scene === scene?.id);
  if (!scene)
    return (
      <Caption>
        {t(
          "Nessuna scena disponibile per questa registrazione.",
          "No frames available for this recording.",
        )}
      </Caption>
    );
  const select = (scene: Scene) => {
    setWriting(false);
    onSelect(scene);
    deck.seek(scene.time);
  };
  return (
    <section className="min-w-0">
      {edition.questions.length ? (
        <header className="mb-4 grid gap-2">
          <h3 className={heading}>
            {t("Scelte di regia", "Shot decisions")} · {open.length}
          </h3>
          <Picker
            label={t("Domanda", "Question")}
            value={activeQuestion?.id ?? ""}
            onChange={(v) => {
              choose(v);
              const match = scenes.find(
                (s) =>
                  s.id === edition.questions.find((q) => q.id === v)?.scene,
              );
              if (match) select(match);
            }}
          >
            <option value="" disabled>
              {t("Scegli una domanda", "Pick a question")}
            </option>
            {edition.questions.map((q) => (
              <option key={q.id} value={q.id}>
                {review.answers[q.id]
                  ? t("Scelta salvata", "Decided")
                  : t("Da decidere", "Open")}{" "}
                · {q.scene} · {q.prompt}
              </option>
            ))}
          </Picker>
        </header>
      ) : null}
      <header className="flex flex-wrap items-center justify-between gap-1">
        <strong className="text-sm font-medium">
          {take.motion || take.story
            ? t("Scena", "Scene")
            : scene.id.startsWith("frame-")
              ? t("Fotogramma", "Frame")
              : scene.id}{" "}
          · {index + 1} / {scenes.length}
        </strong>
        <nav className="flex items-center gap-1">
          {sheet ? (
            <CopyText
              value={sheet}
              label={t("Copia scaletta JSON", "Copy JSON scene sheet")}
            />
          ) : null}
          <IconButton
            label={t("Scena precedente", "Previous shot")}
            className="disabled:opacity-40"
            disabled={!index}
            onClick={() => select(scenes[index - 1])}
          >
            <ChevronLeft />
          </IconButton>
          <IconButton
            label={t("Scena successiva", "Next shot")}
            className="disabled:opacity-40"
            disabled={index >= scenes.length - 1}
            onClick={() => select(scenes[index + 1])}
          >
            <ChevronRight />
          </IconButton>
        </nav>
      </header>
      {take.story ? (
        <Caption className="mt-1 text-xs">
          {take.story === "draft"
            ? t(
                "Prima scaletta dal testo sincronizzato.",
                "Initial shot list from timed lyrics.",
              )
            : t(
                "Scaletta importata per la revisione.",
                "Imported shot list for review.",
              )}
        </Caption>
      ) : null}
      <button
        type="button"
        onClick={() => deck.seek(scene.time, true)}
        className={cn(
          focus,
          "relative mt-3 block w-full overflow-hidden rounded-xl bg-black",
        )}
      >
        {scene.image ? (
          <Image
            width={400}
            height={225}
            unoptimized
            src={scene.image}
            alt={scene.label}
            className="max-h-56 w-full object-contain"
          />
        ) : (
          <bdi className="block p-5 pb-10 text-balance text-white">
            {scene.label}
          </bdi>
        )}
        <strong className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/80 px-2 py-1 font-mono text-xs font-medium text-white">
          <Play className="size-3" />
          {clock(scene.time)}
        </strong>
      </button>
      {scene.label ? <p className="mt-2 font-medium">{scene.label}</p> : null}
      {scene.direction ? (
        <Caption className="mt-2">{scene.direction}</Caption>
      ) : null}
      {scene.lineId ? (
        <button
          type="button"
          className={cn(inlineAction, "mr-4 max-w-full truncate text-xs")}
          onClick={() => scene.lineId && onLine(scene.lineId)}
        >
          {t("Vai al verso", "Go to lyric")} · {scene.word}
        </button>
      ) : null}
      {scene.versions?.length ? (
        <details className="mt-3">
          <summary className={cn(inlineAction, "cursor-pointer")}>
            {t("Confronta le riprese", "Compare shots")} (
            {scene.versions.length})
          </summary>
          <section className="mt-2 grid grid-cols-2 gap-2">
            {scene.versions.map((v) => (
              <figure key={v.video} className="min-w-0">
                <video
                  src={v.video}
                  preload="metadata"
                  playsInline
                  controls
                  className="max-h-56 w-full rounded-lg bg-black"
                  aria-label={v.label}
                >
                  <track kind="captions" label={v.label} />
                </video>
                <figcaption className="mt-2 text-xs">
                  {v.label}
                  <Caption className="text-xs">{v.note}</Caption>
                </figcaption>
              </figure>
            ))}
          </section>
        </details>
      ) : null}
      {writing ? (
        <NoteForm
          key={scene.id}
          mark={{
            target: "scene",
            anchor: scene.id,
            quote: scene.label || scene.id,
            time: scene.time,
          }}
          recording={take.id}
          save={save}
          cancel={() => setWriting(false)}
        />
      ) : (
        <button
          type="button"
          className={inlineAction}
          onClick={() => setWriting(true)}
        >
          <MessageSquarePlus />
          {t("Segna correzione", "Flag a change")}
        </button>
      )}
      {take.motion && take.metrics ? (
        <LocalRender
          lines={take.lines}
          locale={edition.locale}
          motion={take.motion}
          mode="preview"
          from={scene.start ?? scene.time}
          seconds={take.metrics.duration}
        />
      ) : null}
      {activeQuestion ? <Ask question={activeQuestion} props={props} /> : null}
      <section className={cn("mt-4 grid gap-3 border-t pt-4", hairline)}>
        <h4 className={cn("text-sm font-medium", muted)}>
          {edition.questions.length || take.motion || take.story
            ? t("Tutte le scene", "All shots")
            : t("Fotogrammi dal master", "Frames from the master")}
        </h4>
        {pages > 1 ? (
          <Picker
            label={t("Gruppo di scene", "Scene group")}
            value={String(page)}
            onChange={(v) => select(scenes[Number(v) * 12])}
          >
            {Array.from({ length: pages }, (_, i) => i * 12).map((start) => (
              <option key={scenes[start].id} value={String(start / 12)}>
                {start + 1} - {Math.min(start + 12, scenes.length)} ·{" "}
                {clock(scenes[start].time)} -{" "}
                {clock(scenes[Math.min(start + 11, scenes.length - 1)].time)}
              </option>
            ))}
          </Picker>
        ) : null}
        <SceneGrid
          scenes={scenes.slice(page * 12, page * 12 + 12)}
          offset={page * 12}
          current={scene.id}
          select={select}
        />
        <Action onClick={() => props.open("review")}>
          {t("Torna alla revisione", "Back to review")}
        </Action>
      </section>
    </section>
  );
}
