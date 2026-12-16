"use client";

import { cn } from "cn";
import { ArrowUpRight, Check, LockKeyhole, Save } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { needsTake } from "@/lib/production/model";
import { LocalRender } from "./render";
import { ProjectActions, type ReviewProps } from "./review";
import {
  Action,
  action,
  Caption,
  CopyText,
  field,
  hairline,
  heading,
  inlineAction,
  localDate,
  muted,
  useText,
} from "./ui";

export function Release(props: ReviewProps) {
  const { edition, deck, review, save } = props;
  const { take } = deck;
  const t = useText();
  const lang = useLocale();
  const sheet = review.releases[take?.id ?? "draft"];
  const [title, setTitle] = useState(
    sheet?.title ?? take?.releaseTitle ?? edition.title,
  );
  const [slot, setSlot] = useState(sheet?.slot ?? "");
  const [provenance, setProvenance] = useState(
    sheet?.provenance ?? edition.credits ?? "",
  );
  const [playlist, setPlaylist] = useState(sheet?.playlist ?? "");
  const source = edition.source;
  if (source || review.linkedProject)
    return (
      <section className="grid gap-3">
        <ProjectActions {...props} />
        {source &&
        ["approved", "publishing", "published"].includes(source.status) ? (
          <Link
            href={`/projects/${source.projectId}/publish?lang=${edition.locale}`}
            className={action()}
          >
            {t("Apri Pubblica", "Open Publish")}
            <ArrowUpRight />
          </Link>
        ) : null}
      </section>
    );
  const uploaded = take?.upload;
  const changed =
    sheet?.title !== title ||
    sheet?.provenance !== provenance ||
    sheet?.slot !== slot ||
    sheet?.playlist !== playlist;
  const when = slot
    ? `${slot.replace("T", " ")} ${edition.timeZone ?? t("ora locale", "local time")}`
    : "";
  return (
    <section className="grid gap-4">
      <header className="flex items-center justify-between gap-2">
        <h3 className={heading}>{t("Scheda di uscita", "Release sheet")}</h3>
        <CopyText
          label={t("Copia scheda", "Copy release sheet")}
          value={[title, edition.locale, playlist, when, provenance]
            .filter(Boolean)
            .join("\n")}
        />
      </header>
      {uploaded ? (
        <section className="grid gap-1">
          <p className="flex items-center gap-2 font-medium">
            {uploaded.privacy === "private" ? (
              <LockKeyhole className="size-4" />
            ) : null}
            {uploaded.privacy === "private"
              ? t("Privato al caricamento", "Private at upload")
              : uploaded.privacy}
          </p>
          <Caption className="text-xs">
            {localDate(uploaded.date, lang)} ·{" "}
            {t(
              "Verifica lo stato attuale in YouTube Studio.",
              "Check current visibility in YouTube Studio.",
            )}
          </Caption>
        </section>
      ) : (
        <Caption>
          {t(
            "Nessuna conferma di caricamento associata a questo file.",
            "There is no upload record linked to this file.",
          )}
        </Caption>
      )}
      {take?.short ? (
        <details>
          <summary className={cn(inlineAction, "cursor-pointer")}>
            {t("Guarda il verticale", "Watch vertical edit")} · 9:16
          </summary>
          <video
            src={take.short}
            preload="none"
            playsInline
            controls
            className="mt-2 max-h-96 w-full rounded-xl bg-black"
            aria-label={t("Video verticale", "Vertical video")}
          >
            <track kind="captions" label={edition.title} />
          </video>
        </details>
      ) : null}
      {take ? (
        <section
          className={cn("flex flex-wrap gap-x-4 border-y py-2", hairline)}
        >
          {(
            [
              [take.video, t("Video", "Video")],
              [take.audio, t("Audio", "Audio")],
              [take.short, t("Verticale", "Vertical")],
              [take.cover, t("Copertina", "Cover")],
            ] as const
          ).map(([url, label]) =>
            url ? (
              <a
                key={url}
                className={cn(inlineAction, "text-xs")}
                href={url}
                target="_blank"
                rel="noreferrer"
              >
                {label}
                <ArrowUpRight />
              </a>
            ) : null,
          )}
        </section>
      ) : null}
      {take?.motion && take.metrics && review.approved === take.id ? (
        <LocalRender
          lines={take.lines}
          locale={edition.locale}
          mode="master"
          from={0}
          seconds={take.metrics.duration}
          motion={take.motion}
        />
      ) : null}
      {needsTake(edition, review) ||
      (review.take && review.take !== take?.id) ? (
        <>
          <Caption>
            {t(
              "Apri la take scelta prima di preparare il titolo e la data di uscita.",
              "Open your chosen take before preparing its title and date.",
            )}
          </Caption>
          <Action onClick={() => props.open("review")}>
            {t("Vai alla scelta", "Review takes")}
          </Action>
        </>
      ) : (
        <form
          className="grid min-w-0 gap-4 text-sm [&_input]:mt-1.5 [&_textarea]:mt-1.5"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              await save({
                type: "release",
                recording: take?.id,
                title,
                slot,
                provenance,
                playlist,
              })
            ) {
              setTitle(title.trim());
              setProvenance(provenance.trim());
              setPlaylist(playlist.trim());
            }
          }}
        >
          <label>
            {t("Titolo YouTube", "YouTube title")}
            <textarea
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              rows={3}
              maxLength={100}
              required
              className={field}
            />
            <small className={cn("block text-right", muted)}>
              {title.length}/100
            </small>
          </label>
          <label>
            Playlist
            <input
              value={playlist}
              maxLength={120}
              className={field}
              onChange={(event) => setPlaylist(event.target.value)}
              placeholder={t("Nome della playlist", "Playlist name")}
            />
          </label>
          <label className="min-w-0">
            {t("Uscita proposta", "Proposed release")}
            <input
              type="datetime-local"
              value={slot}
              className={cn(field, "max-w-full")}
              onChange={(event) => setSlot(event.target.value)}
            />
            <small className={muted}>
              {edition.timeZone ??
                t("Ora locale del pubblico", "Audience local time")}
            </small>
          </label>
          <label>
            {t(
              "Autori, contributi e licenze",
              "Authors, contributions and licences",
            )}
            <textarea
              value={provenance}
              onChange={(event) => setProvenance(event.target.value)}
              rows={4}
              maxLength={1000}
              className={field}
              placeholder={t(
                "Testo, voce, musica, strumenti AI e diritti d’uso",
                "Lyrics, voice, music, AI tools and usage rights",
              )}
            />
          </label>
          <Action
            type="submit"
            kind="main"
            disabled={!title.trim() || title.length > 100 || !changed}
          >
            {changed ? <Save /> : <Check />}
            {changed
              ? t("Salva scheda", "Save sheet")
              : t("Scheda salvata", "Saved")}
          </Action>
          <Caption className="text-xs">
            {t(
              "Solo pianificazione locale. Non invia il video e non programma la pubblicazione.",
              "Local planning only. This does not upload or schedule a video.",
            )}
          </Caption>
        </form>
      )}
    </section>
  );
}
