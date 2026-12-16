"use client";

import { cn } from "cn";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  FileText,
  Headphones,
  Languages,
  Play,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useLocale } from "@/components/locale-provider";
import {
  audioChecks,
  audioPick,
  canApprove,
  type Edition,
  type Recording,
  type Review,
  requiresNative,
} from "@/lib/production/model";
import type { Deck } from "./deck";
import { Notes } from "./notes";
import {
  Action,
  action,
  Caption,
  clock,
  field,
  focus,
  hairline,
  heading,
  inlineAction,
  localDate,
  muted,
  type Panel,
  type Save,
  useText,
} from "./ui";

export type ReviewProps = {
  edition: Edition;
  review: Review;
  deck: Deck;
  save: Save;
  open: (panel: Panel) => void;
};

function Measurements({
  take,
  all = true,
}: {
  take: Recording;
  all?: boolean;
}) {
  const t = useText();
  const lang = useLocale();
  const m = take.metrics;
  if (!m) return null;
  const qa = audioChecks(m);
  const number = (n: number | null) =>
    n?.toLocaleString(lang, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 2,
    }) ?? "-";
  const values = [
    {
      label: t("Volume", "Loudness"),
      value: `${number(m.lufs)} LUFS`,
      ok: qa.loudness,
    },
    { label: t("Picco", "Peak"), value: `${number(m.peak)} dBTP`, ok: qa.peak },
    ...(all
      ? [
          {
            label: t("Video", "Video"),
            value: m.width
              ? `${m.width} × ${m.height}`
              : t("Solo audio", "Audio only"),
            ok: m.width ? m.decoded : null,
          },
          {
            label: t("Scarto di durata", "Timing gap"),
            value:
              m.timingDelta == null
                ? t("Non misurato", "Not measured")
                : `${number(m.timingDelta)} s`,
            ok: qa.duration,
          },
        ]
      : []),
  ];
  return (
    <section className="grid gap-2 text-sm tabular-nums">
      {values.map((row) => (
        <dl key={row.label} className="flex items-center justify-between gap-2">
          <dt className={muted}>{row.label}</dt>
          <dd
            className={cn(
              "flex items-center gap-1.5 font-medium",
              row.ok === false &&
                "text-[color-mix(in_srgb,var(--warning),var(--fg)_20%)]",
            )}
          >
            {row.value}
            {row.ok === false ? (
              <CircleAlert
                aria-label={t("Fuori soglia", "Out of range")}
                className="size-4"
              />
            ) : row.ok ? (
              <Check
                aria-label={t("Nella soglia", "Within target")}
                className="size-4 text-(--success)"
              />
            ) : null}
          </dd>
        </dl>
      ))}
    </section>
  );
}

export function Quality({
  take,
  open,
}: {
  take: Recording;
  open: (panel: Panel) => void;
}) {
  const t = useText();
  if (!take.metrics) return null;
  const warnings = take.lines.filter((line) => line.wordOrderWarning).length;
  return (
    <details className={cn("mt-4 border-t pt-4", hairline)}>
      <summary
        className={cn(focus, "cursor-pointer rounded-lg py-1 font-medium")}
      >
        {t("Controllo tecnico", "Technical checks")}
      </summary>
      <section className="mt-3 grid gap-3">
        <Measurements take={take} />
        {warnings ? (
          <button
            className={cn(inlineAction, "justify-start text-left")}
            type="button"
            onClick={() => open("lyrics")}
          >
            <CircleAlert className="text-(--warning)" />
            {t(
              `Verifica i tempi di ${warnings} righe nel testo`,
              `Check word timing on ${warnings} lines`,
            )}
            <ArrowRight />
          </button>
        ) : null}
        {take.motion ? (
          <details>
            <summary
              className={cn(
                focus,
                "cursor-pointer rounded-lg py-1 text-sm font-medium",
              )}
            >
              {t("Confronto col master", "Master comparison")} ·{" "}
              {take.motion.checks.length}
            </summary>
            <Caption className="my-2 text-xs">
              {t(
                "Somiglianza strutturale (SSIM) su immagini 960 × 540. Il valore 1 indica immagini identiche.",
                "Structural similarity (SSIM) at 960 × 540. A score of 1 means identical images.",
              )}
            </Caption>
            <ul className="grid grid-cols-2 gap-2 text-xs tabular-nums">
              {take.motion.checks.map((check) => (
                <li
                  key={check.time}
                  className="flex items-center justify-between gap-2 rounded-lg bg-(--surface-glass) p-2"
                >
                  <time className={muted}>{clock(check.time)}</time>
                  {check.ssim.toFixed(4)}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <Caption className="text-xs">
          {t(
            "Obiettivi del master audio: da -15 a -13 LUFS, picco fino a -1 dBTP. Scarto massimo rispetto ai tempi del brano di 0,5 s.",
            "Master targets are -15 to -13 LUFS and up to -1 dBTP. Timing tolerance is 0.5 s.",
          )}
        </Caption>
      </section>
    </details>
  );
}

function Choose({ edition, deck, save }: ReviewProps) {
  const t = useText();
  const suggested = audioPick(edition);
  return (
    <section className="grid gap-4">
      <h3 className={heading}>
        {t("Quale take teniamo?", "Which take should we keep?")}
      </h3>
      <Caption>
        {t(
          "Passa da una take all’altra senza perdere il punto di ascolto.",
          "Switch takes to hear the same moment in each recording.",
        )}
      </Caption>
      <ol className="grid gap-2">
        {edition.recordings.map((r) => {
          const active = deck.take.id === r.id;
          const m = r.metrics;
          const qa = audioChecks(m);
          return (
            <li key={r.id}>
              <button
                type="button"
                aria-pressed={active}
                onClick={() =>
                  active
                    ? deck.toggle()
                    : deck.switchTake(r.id, undefined, true)
                }
                className={cn(
                  focus,
                  "grid w-full gap-2 rounded-xl p-3 text-left transition-colors",
                  active
                    ? "bg-(--surface-glass-hover) ring-1 ring-(--fg-muted) ring-inset"
                    : "bg-(--surface-glass) hover:bg-(--surface-glass-hover)",
                )}
              >
                <strong className="flex items-center gap-2 font-semibold">
                  {active ? (
                    <Headphones className="size-4" />
                  ) : (
                    <Play className="size-4" />
                  )}{" "}
                  Take {r.title}
                  {m ? (
                    <time
                      className={cn(
                        "ml-auto font-mono text-xs font-normal",
                        muted,
                      )}
                    >
                      {clock(m.duration)}
                    </time>
                  ) : null}
                </strong>
                {m ? (
                  <small
                    className={cn(
                      "flex flex-wrap items-center gap-x-3 text-xs tabular-nums",
                      muted,
                    )}
                  >
                    <b
                      className={cn(
                        "font-medium",
                        qa.loudness === false &&
                          "text-[color-mix(in_srgb,var(--warning),var(--fg)_20%)]",
                      )}
                    >
                      {m.lufs ?? "-"} LUFS
                    </b>
                    <b
                      className={cn(
                        "inline-flex items-center gap-1 font-medium",
                        qa.peak === false &&
                          "text-[color-mix(in_srgb,var(--warning),var(--fg)_20%)]",
                      )}
                    >
                      {m.peak ?? "-"} dBTP
                      {qa.peak === false ? (
                        <CircleAlert className="size-3.5" />
                      ) : null}
                    </b>
                  </small>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
      {suggested ? (
        <section className="flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-(--success)" />
          <p className="text-sm text-pretty leading-relaxed">
            <strong className="font-semibold">
              {t(
                `Consiglio la ${suggested.title}.`,
                `I suggest ${suggested.title}.`,
              )}
            </strong>{" "}
            {t(
              "È l’unica che rispetta le soglie audio.",
              "It’s the only take within the audio targets.",
            )}
            {edition.recordings
              .filter((r) => r.metrics?.peak != null && r.metrics.peak > -1)
              .map((r) => (
                <b key={r.id} className="font-normal">
                  {" "}
                  {t(
                    `La ${r.title} supera il limite di picco di ${((r.metrics?.peak ?? 0) + 1).toFixed(1).replace(".", ",")} dB.`,
                    `${r.title} exceeds the peak target by ${((r.metrics?.peak ?? 0) + 1).toFixed(1)} dB.`,
                  )}
                </b>
              ))}
          </p>
        </section>
      ) : null}
      <Action
        kind="main"
        className="w-full"
        onClick={() => save({ type: "take", id: deck.take.id })}
      >
        <Check />
        {t("Scegli la take", "Choose take")} {deck.take.title}
      </Action>
      <Caption className="text-center text-xs">
        {t(
          "Modificabile. Nessun costo o invio.",
          "You can change this. No cost or upload.",
        )}
      </Caption>
    </section>
  );
}

function Reviewer({ review, save }: ReviewProps) {
  const t = useText();
  const [name, setName] = useState(review.reviewer ?? "");
  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim()) await save({ type: "reviewer", name });
      }}
    >
      <Languages className="size-6" />
      <h3 className={heading}>
        {t("Chi ha verificato la lingua?", "Who checked this language?")}
      </h3>
      <Caption>
        {t(
          "Registra il nome del madrelingua dopo la verifica di testo, accento e battute.",
          "Record the native speaker’s name once they have checked the lyrics, accent and jokes.",
        )}
      </Caption>
      <input
        required
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={field}
        maxLength={140}
        placeholder={t("Nome del revisore", "Reviewer name")}
        aria-label={t("Nome del revisore", "Reviewer name")}
      />
      <Action type="submit" kind="main" disabled={!name.trim()}>
        {t("Registra verifica", "Record review")}
      </Action>
    </form>
  );
}

export function ProjectActions({
  edition,
  review,
}: Pick<ReviewProps, "edition" | "review">) {
  const t = useText();
  const source = edition.source;
  const status = source?.status;
  const projectId = source?.projectId ?? review.linkedProject;
  if (!projectId) return null;
  const href = source?.href ?? `/projects/${projectId}`;
  const labels: Record<string, string> = {
    lyrics_review: t("Rivedi il testo", "Review lyrics"),
    takes_review: t("Scegli la take", "Choose a take"),
    video_review: t("Controlla il video", "Check the video"),
    failed: t("Controlla l’errore", "Check error"),
    approved: t("Video approvato", "Video approved"),
    published: t("Pubblicato", "Published"),
    audio_ready: t("Audio pronto", "Audio ready"),
    publishing: t("Invio in corso", "Upload in progress"),
    song_queued: t("Audio in coda", "Audio queued"),
    producing: t("Video in lavorazione", "Rendering video"),
    drafting: t("Scrittura in corso", "Writing lyrics"),
    analysing: t("Analisi in corso", "Analyzing"),
  };
  return (
    <section className="grid gap-3">
      <h3 className={heading}>
        {(status && labels[status]) ||
          t("Progetto collegato", "Linked project")}
      </h3>
      {source?.queue ? (
        <Caption>
          {t("Posizione in coda", "Queue position")} {source.queue}
        </Caption>
      ) : null}
      <Caption>
        {t(
          "Nel progetto trovi le operazioni, i costi e le conferme richieste.",
          "Open the project to see jobs, costs and requested approvals.",
        )}
      </Caption>
      <Link href={href} className={action("main")}>
        {t("Apri progetto", "Open project")}
        <ArrowRight />
      </Link>
    </section>
  );
}

function Decision(props: ReviewProps) {
  const { edition, deck, review, save, open } = props;
  const t = useText();
  const lang = useLocale();
  const take = deck.take;
  if (edition.source || review.linkedProject)
    return <ProjectActions {...props} />;
  if (!take)
    return (
      <section className="grid gap-3">
        <FileText className="size-6" />
        <h3 className={heading}>
          {review.lyricsApproved
            ? t("Testo approvato", "Lyrics approved")
            : t("Il testo è pronto?", "Are the lyrics ready?")}
        </h3>
        <Action kind="main" onClick={() => open("lyrics")}>
          {review.lyricsApproved
            ? t("Importa audio", "Import audio")
            : t("Apri testo", "Open lyrics")}
          <ArrowRight />
        </Action>
      </section>
    );
  if (edition.recordings.length > 1 && !review.take)
    return <Choose {...props} />;
  if (review.take && review.take !== take.id)
    return (
      <section className="grid gap-3">
        <h3 className={heading}>
          {t(
            "Stai ascoltando un’alternativa",
            "You’re auditioning another take",
          )}
        </h3>
        <Action onClick={() => deck.switchTake(review.take ?? take.id)}>
          {t("Torna alla scelta", "Return to selection")}
        </Action>
        <Action onClick={() => save({ type: "take", id: take.id })}>
          {t("Scegli invece", "Choose instead")} {take.title}
        </Action>
      </section>
    );
  if (edition.questions.some((q) => !review.answers[q.id]))
    return (
      <section className="grid gap-3">
        <h3 className={heading}>{t("Scelte sulle scene", "Shot decisions")}</h3>
        <Caption>
          {edition.questions.find((q) => !review.answers[q.id])?.prompt}
        </Caption>
        <Action kind="main" onClick={() => open("scenes")}>
          {t("Guarda le alternative", "See options")}
          <ArrowRight />
        </Action>
      </section>
    );
  if (requiresNative(edition) && !review.reviewer)
    return <Reviewer {...props} />;
  const issues = review.notes.filter((note) => !note.done).length;
  return (
    <section className="grid gap-3">
      {review.take ? (
        <header className="flex flex-wrap items-center justify-between gap-2">
          <strong className="flex items-center gap-2 text-sm font-medium">
            <Check className="size-4 text-(--success)" />
            Take {take.title}
          </strong>
          <button
            type="button"
            onClick={() => save({ type: "take", id: null })}
            className={inlineAction}
          >
            <Undo2 />
            {t("Cambia scelta", "Change selection")}
          </button>
        </header>
      ) : null}
      <h3 className={heading}>
        {issues
          ? t("Correzioni aperte", "Open fixes")
          : review.approved
            ? t("Montaggio approvato", "Edit approved")
            : take.upload
              ? t("Caricamento registrato", "Recorded upload")
              : take.video
                ? t("Il montaggio è pronto?", "Is the edit ready?")
                : t("Ascolta il master", "Review the master")}
      </h3>
      {review.reviewer ? (
        <Caption>
          {t("Verifica linguistica di", "Language checked by")}{" "}
          {review.reviewer}
        </Caption>
      ) : null}
      {take.upload ? (
        <Caption>
          {localDate(take.upload.date, lang)} ·{" "}
          {take.upload.privacy === "private"
            ? t("Privato al caricamento", "Private at upload")
            : take.upload.privacy}
          .{" "}
          {t(
            "Stato attuale da verificare su YouTube.",
            "Check the current status on YouTube.",
          )}
        </Caption>
      ) : null}
      {take.metrics ? <Measurements take={take} all={false} /> : null}
      {issues ? (
        <Caption>
          {t(
            "Apri le note qui sotto. Verifica le correzioni prima di approvare il video.",
            "Check the notes below. Verify fixes before approving the video.",
          )}
        </Caption>
      ) : review.approved ? (
        <Action kind="white" onClick={() => open("release")}>
          {t("Prepara l’uscita", "Prepare release")}
          <ArrowRight />
        </Action>
      ) : take.video ? (
        <>
          <Action kind="white" onClick={() => open("scenes")}>
            {t("Controlla le scene", "Review scenes")}
            <ArrowRight />
          </Action>
          <Action
            kind="main"
            disabled={!canApprove(edition, review, take.id)}
            onClick={() => save({ type: "approve", id: take.id })}
          >
            {t("Approva montaggio", "Approve edit")}
          </Action>
        </>
      ) : null}
      {review.approved ? (
        <button
          type="button"
          className={inlineAction}
          onClick={() => save({ type: "approve", id: null })}
        >
          <Undo2 />
          {t("Riapri revisione", "Reopen review")}
        </button>
      ) : null}
      {take.video ? (
        <Caption className="text-xs">
          {t(
            "La conferma resta sul PC. Il video non viene pubblicato.",
            "Approval stays on this PC. It does not publish the video.",
          )}
        </Caption>
      ) : null}
    </section>
  );
}

export function ReviewPanel(props: ReviewProps) {
  return (
    <>
      <Decision {...props} />
      {props.deck.take ? (
        <Quality take={props.deck.take} open={props.open} />
      ) : null}
      {!props.edition.source ? <Notes {...props} /> : null}
    </>
  );
}
