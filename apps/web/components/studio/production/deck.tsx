"use client";

import { cn } from "cn";
import {
  Captions,
  ChevronsRight,
  Expand,
  Headphones,
  LoaderCircle,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { captions } from "@/lib/production/captions";
import type { Edition, Line, Review } from "@/lib/production/model";
import { usePlayer } from "@/store/player";
import { IconButton } from "../ui";
import { Action, clock, focus, formatOf, muted, useText } from "./ui";

export function useDeck(edition: Edition, review: Review) {
  const [id, setId] = useState(
    edition.source?.chosen ?? review.take ?? edition.recordings[0]?.id,
  );
  const take =
    edition.recordings.find((r) => r.id === id) ?? edition.recordings[0];
  const el = useRef<HTMLVideoElement>(null);
  const next = useRef<{ time: number; play: boolean } | null>(null);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [isPlaying, setPlaying] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [isMuted, setMuted] = useState(false);
  const [failed, setFailed] = useState(false);
  const duration = length || take?.metrics?.duration || 0;
  const t = useText();

  const play = () => {
    const media = el.current;
    if (!media) return;
    const player = usePlayer.getState();
    if (player.playing) player.toggle();
    setFailed(false);
    media.play().catch((error) => {
      if (error.name === "AbortError" || media !== el.current) return;
      setBusy(false);
      if (error.name === "NotAllowedError")
        toast.error(t("Premi Riproduci per iniziare.", "Press Play to start."));
      else setFailed(true);
    });
  };
  const seek = (seconds: number, autoplay = false) => {
    const media = el.current;
    if (!media) return;
    const pos = Math.max(0, Math.min(seconds, duration || seconds));
    setTime(pos);
    if (media.readyState === 0) {
      next.current = { time: pos, play: autoplay || !media.paused };
      if (media.networkState !== 2) media.load();
    } else {
      media.currentTime = pos;
      if (autoplay) play();
    }
  };
  const switchTake = (target: string, position?: number, audition = false) => {
    if (target === take?.id) {
      if (position !== undefined) seek(position);
      if (audition) play();
      return;
    }
    const current = el.current;
    const second = position ?? current?.currentTime ?? 0;
    next.current = {
      time: second,
      play: audition || (!!current && !current.paused),
    };
    current?.pause();
    setPlaying(false);
    setFailed(false);
    setBusy(true);
    setLength(0);
    setTime(second);
    setId(target);
  };
  const ready = () => {
    const media = el.current;
    if (!media || !Number.isFinite(media.duration)) return;
    setLength(media.duration);
    const pending = next.current;
    next.current = null;
    if (pending) {
      media.currentTime = Math.max(
        0,
        Math.min(media.duration - 0.1, pending.time),
      );
      setTime(media.currentTime);
      if (pending.play) play();
    }
    setBusy(false);
  };
  useEffect(() => {
    function manage(event: Event) {
      if (event.target !== el.current) el.current?.pause();
    }
    function controls() {
      if (el.current)
        el.current.controls = document.fullscreenElement === el.current;
    }
    document.addEventListener("play", manage, true);
    document.addEventListener("fullscreenchange", controls);
    return () => {
      document.removeEventListener("play", manage, true);
      document.removeEventListener("fullscreenchange", controls);
    };
  }, []);
  const toggle = () => {
    if (!el.current) return;
    if (!el.current.paused) {
      el.current.pause();
      return;
    }
    if (failed) {
      next.current = { play: true, time };
      el.current.load();
    }
    play();
  };
  return {
    el,
    take,
    locale: edition.locale,
    time,
    setTime,
    duration,
    isPlaying,
    setPlaying,
    isBusy,
    setBusy,
    isMuted,
    setMuted,
    failed,
    setFailed,
    ready,
    seek,
    toggle,
    switchTake,
  };
}
export type Deck = ReturnType<typeof useDeck>;

export function currentLine(lines: Line[], time: number) {
  return lines.findLastIndex((l) => l.start !== undefined && l.start <= time);
}

function Waveform({ deck }: { deck: Deck }) {
  const t = useText();
  const { time, duration, take, seek } = deck;
  const peaks = take.waveform;
  const progress = duration ? Math.min(1, time / duration) : 0;
  const clip = useId();
  const bars = useMemo(
    () =>
      peaks
        .map((value, i) => {
          const height = Math.max(6, value * 0.94);
          return `M${i * 4 + 1.5} ${(100 - height) / 2}v${height}`;
        })
        .join(" "),
    [peaks],
  );
  return (
    <label className="relative flex h-12 w-full min-w-0 cursor-pointer items-center rounded-lg focus-within:ring-2 focus-within:ring-(--brand)">
      <svg
        aria-hidden
        className="h-10 w-full"
        viewBox="0 0 960 100"
        preserveAspectRatio="none"
      >
        {peaks.length === 0 ? (
          <>
            <rect y="46" width="960" height="8" fill="var(--fg-subtle)" />
            <rect
              y="46"
              width={progress * 960}
              height="8"
              fill="var(--brand)"
            />
          </>
        ) : (
          <g strokeWidth="2.75" strokeLinecap="round">
            <clipPath id={clip}>
              <rect width={progress * 960} height={100} />
            </clipPath>
            <path d={bars} stroke="var(--fg-subtle)" />
            <path d={bars} stroke="var(--brand)" clipPath={`url(#${clip})`} />
          </g>
        )}
        <rect
          x={Math.min(956, progress * 960)}
          width="4"
          height="100"
          rx="2"
          fill="var(--fg)"
        />
      </svg>
      <input
        type="range"
        min={0}
        step="0.1"
        max={duration || 1}
        value={Math.min(time, duration)}
        disabled={!duration}
        aria-label={t("Posizione nel brano", "Song position")}
        aria-valuetext={`${clock(time)} / ${clock(duration)}`}
        onChange={(event) => seek(Number(event.target.value))}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </label>
  );
}

// Some system media players do not forward the browser session. Check only
// the indexed, same-origin asset, without downloading another copy or
// including session data in a URL.
function PlaybackIssue({ src }: { src?: string }) {
  const t = useText();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!src || !/^\/api\/studio\/media\/[a-f0-9]{32}$/u.test(src)) return;
    const controller = new AbortController();
    void fetch(src, {
      method: "HEAD",
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
      mode: "same-origin",
    })
      .then((response) => {
        if (!controller.signal.aborted) setAvailable(response.ok);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [src]);
  return (
    <p role="status">
      {available
        ? t(
            "Il file è disponibile. Se il lettore non parte, apri Regia in Edge o Firefox su questo PC.",
            "The file is available. If playback fails, open Studio in Edge or Firefox on this PC.",
          )
        : t(
            "File non disponibile. Riprova o aggiorna il catalogo.",
            "Media unavailable. Retry or refresh the catalog.",
          )}
    </p>
  );
}

export function Screen({
  deck,
  title,
  onLine,
}: {
  deck: Deck;
  title: string;
  onLine: (line: Line) => void;
}) {
  const t = useText();
  const {
    el,
    take,
    time,
    duration,
    isPlaying,
    setPlaying,
    isBusy,
    setBusy,
    failed,
    setFailed,
    isMuted,
    setMuted,
    toggle,
    seek,
  } = deck;
  const [captioning, setCaptioning] = useState(false);
  const subs = useMemo(
    () => ({ srcLang: deck.locale, src: captions(take.lines) }),
    [deck.locale, take.lines],
  );
  useEffect(() => {
    const tracks = el.current?.textTracks;
    const track = tracks?.[0];
    if (!tracks || !track || !subs.src) return;
    track.mode = captioning ? "showing" : "disabled";
    const sync = () => setCaptioning(track.mode === "showing");
    tracks.addEventListener("change", sync);
    return () => tracks.removeEventListener("change", sync);
  }, [el, subs, captioning]);
  const chorus = take.lines.find(
    (l) =>
      /chorus|ritornello|refren|refrain|припев|サビ/iu.test(l.section) &&
      !/pre[- ]?chorus/iu.test(l.section),
  );
  const index = currentLine(take.lines, time);
  const line = take.lines[Math.max(0, index)];
  const image = take.cover ?? take.scenes.find((s) => s.image)?.image;
  const label = isPlaying ? t("Pausa", "Pause") : t("Riproduci", "Play");
  const isPortrait = (take.metrics?.height ?? 0) > (take.metrics?.width ?? 0);
  const position = clock(time);
  return (
    <figure aria-label={title} className="min-w-0">
      <section
        className={cn(
          "relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-2xl bg-black",
          isPortrait && "max-h-[55dvh] min-h-72",
        )}
      >
        {isPortrait && image ? (
          <Image
            width={400}
            height={225}
            unoptimized
            className="absolute inset-0 size-full scale-110 object-cover opacity-30 blur-2xl"
            aria-hidden
            src={image}
            alt=""
          />
        ) : null}
        {!image && !take.video ? (
          <Music2 className="absolute size-16 text-(--fg-muted)" aria-hidden />
        ) : null}
        <video
          key={take.id}
          ref={el}
          src={take.video ?? take.audio}
          playsInline
          muted={isMuted}
          className="relative block size-full object-contain"
          preload="metadata"
          poster={image}
          aria-label={title}
          onLoadedMetadata={deck.ready}
          onPlaying={() => {
            setPlaying(true);
            setBusy(false);
          }}
          onPlay={() => setPlaying(true)}
          onCanPlay={() => setBusy(false)}
          onWaiting={() => setBusy(true)}
          onPause={() => {
            setPlaying(false);
            setBusy(false);
          }}
          onTimeUpdate={(event) =>
            deck.setTime(event.currentTarget.currentTime)
          }
          onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
          onError={() => {
            setFailed(true);
            setBusy(false);
            setPlaying(false);
          }}
        >
          <track
            kind="captions"
            {...subs}
            label={t("Testo sincronizzato", "Synced lyrics")}
          />
        </video>
        {failed ? (
          <figcaption className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 p-4 text-center text-sm text-white">
            <PlaybackIssue key={take.id} src={take.video ?? take.audio} />
            <Action onClick={toggle} kind="main">
              {t("Riprova", "Retry")}
            </Action>
          </figcaption>
        ) : (
          <button
            type="button"
            onClick={toggle}
            aria-label={label}
            className={cn(
              focus,
              "group absolute inset-0 flex cursor-pointer items-end justify-end p-3 sm:p-4",
            )}
          >
            <strong
              className={cn(
                "flex items-center gap-2 rounded-full bg-black/75 px-4 py-2 text-sm font-medium text-white transition-opacity",
                isPlaying &&
                  !isBusy &&
                  "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
              )}
            >
              {isBusy ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="size-4" fill="currentColor" />
              ) : (
                <Play className="size-4" fill="currentColor" />
              )}
              {isBusy ? t("Caricamento", "Loading") : label}
            </strong>
          </button>
        )}
      </section>
      <section className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={toggle}
          aria-label={label}
          className={cn(
            focus,
            "inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-(--fg) text-(--bg) transition-transform active:scale-95",
          )}
        >
          {isPlaying ? (
            <Pause className="size-5" fill="currentColor" />
          ) : (
            <Play className="ml-0.5 size-5" fill="currentColor" />
          )}
        </button>
        <Waveform deck={deck} />
        <time className="shrink-0 font-mono text-xs tabular-nums">
          {position}
          <small className={cn(muted, "text-xs")}> / {clock(duration)}</small>
        </time>
      </section>
      <section className="flex flex-wrap items-center gap-1">
        <IconButton
          label={t("Indietro di 5 secondi", "Back 5 seconds")}
          className="size-9 bg-transparent"
          onClick={() => seek(time - 5)}
        >
          <RotateCcw />
        </IconButton>
        <IconButton
          label={
            isMuted ? t("Riattiva audio", "Unmute") : t("Silenzia", "Mute")
          }
          className="size-9 bg-transparent"
          onClick={() => setMuted(!isMuted)}
        >
          {isMuted ? <VolumeX /> : <Volume2 />}
        </IconButton>
        {chorus?.start !== undefined ? (
          <Action
            kind="simple"
            className="px-2 text-xs"
            onClick={() => seek(chorus.start ?? 0, true)}
          >
            <Headphones />
            {t("Ritornello", "Chorus")}
          </Action>
        ) : null}
        <small className={cn("ml-auto text-xs", muted)}>{formatOf(take)}</small>
        {subs.src ? (
          <IconButton
            label={t("Sottotitoli", "Captions")}
            active={captioning}
            className="size-9 bg-transparent"
            onClick={() => setCaptioning(!captioning)}
          >
            <Captions />
          </IconButton>
        ) : null}
        {take.video ? (
          <IconButton
            className="size-9 bg-transparent"
            label={t("Schermo intero", "Fullscreen")}
            onClick={async () => {
              const video = el.current;
              if (!video) return;
              try {
                if (video.requestFullscreen) await video.requestFullscreen();
                else
                  (
                    video as HTMLVideoElement & {
                      webkitEnterFullscreen: () => void;
                    }
                  ).webkitEnterFullscreen();
              } catch {
                toast.error(
                  t(
                    "Schermo intero non disponibile.",
                    "Fullscreen unavailable.",
                  ),
                );
              }
            }}
          >
            <Expand />
          </IconButton>
        ) : null}
      </section>
      {line ? (
        <button
          type="button"
          onClick={() => onLine(line)}
          className={cn(
            focus,
            "mt-3 flex w-full items-center gap-3 rounded-xl bg-(--surface-glass) p-4 text-left text-sm hover:bg-(--surface-glass-hover)",
          )}
        >
          <time className={cn(muted, "font-mono text-xs tabular-nums")}>
            {clock(line.start ?? 0)}
          </time>
          <strong className="min-w-0 grow font-medium">{line.text}</strong>
          <ChevronsRight className={cn(muted, "size-4 shrink-0")} />
        </button>
      ) : null}
    </figure>
  );
}
