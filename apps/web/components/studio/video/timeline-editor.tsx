"use client";
import {
  captionStyle,
  locateTime,
  type TimelineOp,
  timedWords,
  timelineState,
} from "@mellodifai/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { exportTimeline, updateTimeline } from "@/app/actions/timeline";
import { useLocale } from "@/components/locale-provider";
import { ToolPage } from "@/components/studio/tool-page";
import type { Clip } from "@/lib/studio/clips";
import { type StudioKey, st } from "@/lib/studio/i18n";
import type { timelineDraft } from "@/lib/studio/timeline";
import { EditVersion } from "./edit-tab";

type Draft = Awaited<ReturnType<typeof timelineDraft>>;
const button =
  "min-h-10 rounded-xl bg-[var(--surface-2)] px-3 text-sm font-semibold disabled:opacity-40";
const stamp = (ms: number) => (ms / 1000).toFixed(2) + " s";

export function TimelineEditor({
  version,
  initial,
  clip,
}: {
  version: string;
  initial: Draft;
  clip: Pick<Clip, "title" | "art">;
}) {
  const lang = useLocale();
  const t = (key: StudioKey) => st(lang, key);
  const [draft, setDraft] = useState(initial);
  const [duration, setDuration] = useState(initial.history?.duration ?? 0);
  const [time, setTime] = useState(0);
  const [playable, setPlayable] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [snap, setSnap] = useState(true);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState(false);
  const [job, setJob] = useState("");
  const [first, setFirst] = useState(0),
    [last, setLast] = useState(0);
  const [layout, setLayout] = useState<"blur" | "crop">("blur");
  const [platform, setPlatform] = useState<"shorts" | "reels" | "tiktok">(
    "shorts",
  );
  const player = useRef<HTMLVideoElement>(null);
  // On a direct visit the native player can load metadata before React hydrates.
  // Initialize from its current ready state as well as future metadata events.
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    const start = initial.history
      ? (timelineState(initial.history).segments[0]?.start ?? 0)
      : 0;
    function ready() {
      if (!video || !Number.isFinite(video.duration) || video.duration <= 0)
        return;
      setPlayable(true);
      setMediaError(false);
      setDuration(Math.round(video.duration * 1000));
      video.currentTime = start / 1000;
    }
    video.addEventListener("loadedmetadata", ready);
    if (video.readyState >= 1) ready();
    return () => video.removeEventListener("loadedmetadata", ready);
  }, [initial.history]);
  // Keep the edit controls usable on browsers without a decoder for this source.
  useEffect(() => {
    if (duration || !initial.source) return;
    const controller = new AbortController();
    fetch(`/media/edit-files/${initial.source}?preview=metadata`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const { duration: measured } = await response.json();
        if (!Number.isSafeInteger(measured) || measured <= 0) throw Error();
        if (!controller.signal.aborted) setDuration(measured);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [duration, initial.source]);
  const active = useRef(0);
  const history = useMemo(
    () =>
      draft.history ?? { duration: duration || 1, cursor: 0, operations: [] },
    [draft.history, duration],
  );
  const { segments, length, style, short } = useMemo(
    () => timelineState(history),
    [history],
  );
  const words = useMemo(() => timedWords(draft.timing), [draft.timing]);
  const pos = locateTime(segments, time);
  const segment = pos && segments[pos.index];
  const lines = draft.timing?.lines ?? [];
  const lineIndex = lines.findIndex(
    (l) => pos && l.start * 1000 <= pos.source && l.end * 1000 > pos.source,
  );
  const captionWords = words[lineIndex] ?? [];
  function seek(value: number, magnet = false) {
    let target = Math.max(0, Math.min(value, length));
    const point = locateTime(segments, target);
    if (!point || !player.current) return;
    if (snap && magnet) {
      const s = segments[point.index]!;
      let distance = 151;
      for (const line of lines) {
        const mark = Math.round(line.start * 1000);
        const delta = Math.abs(mark - point.source);
        if (mark >= s.start && mark < s.end && delta < distance) {
          distance = delta;
          target = point.offset + mark - s.start;
        }
      }
    }
    const next = locateTime(segments, target)!;
    active.current = next.index;
    player.current.currentTime = next.source / 1000;
    setTime(target);
  }
  function toggle() {
    const video = player.current;
    if (!video || !length || !playable) return;
    if (video.paused) {
      if (time >= length) seek(0);
      void video.play().catch(() => setError(true));
    } else video.pause();
  }
  // Advance in edited time and seek over source gaps at each cut.
  useEffect(() => {
    if (!playing) return;
    const state = timelineState(
      draft.history ?? { duration: duration || 1, cursor: 0, operations: [] },
    );
    let frame = 0;
    function tick() {
      const video = player.current;
      const index = active.current;
      const s = state.segments[index];
      if (!video || !s) return;
      const ms = Math.round(video.currentTime * 1000);
      const offset = state.segments
        .slice(0, index)
        .reduce((n, c) => n + c.end - c.start, 0);
      if (!video.seeking && ms >= s.end) {
        const next = state.segments[index + 1];
        if (!next) {
          video.pause();
          setTime(state.length);
          return;
        }
        active.current++;
        video.currentTime = next.start / 1000;
        setTime(offset + s.end - s.start);
      } else if (!video.seeking) setTime(offset + Math.max(0, ms - s.start));
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, draft.history, duration]);
  async function act(op: TimelineOp | "undo" | "redo" | "export") {
    if (locked.current || !draft.source || !duration) return;
    player.current?.pause();
    locked.current = true;
    setBusy(true);
    setError(false);
    try {
      if (op === "export") {
        const res = await exportTimeline(version, draft.revision);
        if (!res?.ok || !res.id) throw Error();
        setJob(res.id);
      } else {
        const next = await updateTimeline(
          version,
          draft.source,
          draft.revision,
          duration,
          op,
        );
        if (!next?.history) throw Error();
        setDraft(next);
        const state = timelineState(next.history);
        const target = Math.min(time, state.length);
        const p = locateTime(state.segments, target);
        if (p && player.current) {
          active.current = p.index;
          player.current.currentTime = p.source / 1000;
        }
        setTime(target);
      }
    } catch {
      setError(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const canSplit = !!(
    pos &&
    segment &&
    pos.source > segment.start &&
    pos.source < segment.end
  );
  function split() {
    if (pos && canSplit)
      void act({ type: "split", index: pos.index, at: pos.source });
  }
  function remove() {
    if (pos) void act({ type: "delete", index: pos.index });
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.repeat ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest("input:not([type=range]),select,textarea")))
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (
          e.shiftKey
            ? history.cursor < history.operations.length
            : history.cursor > 0
        )
          void act(e.shiftKey ? "redo" : "undo");
      } else if (e.ctrlKey || e.metaKey) return;
      else if (e.code === "Space") {
        if ((e.target as HTMLElement)?.closest("button,a")) return;
        toggle();
      } else if (e.key.toLowerCase() === "s") split();
      else if (e.key === "Delete") remove();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const enabled = duration > 0 && !busy;
  return (
    <ToolPage
      clip={clip}
      eyebrow={t("timeline.title")}
      subtitle={t("timeline.hint")}
    >
      {!draft.source ? (
        <p>{t("vedit.missingSource")}</p>
      ) : (
        <>
          <figure className="relative grid place-items-center overflow-hidden rounded-xl bg-black">
            <video
              ref={player}
              className={
                short
                  ? "aspect-[9/16] max-h-80 max-w-full " +
                    (short.layout === "crop"
                      ? "object-cover"
                      : "object-contain")
                  : "max-h-80 max-w-full"
              }
              aria-label={t("vedit.video")}
              preload="auto"
              playsInline
              src={"/media/edit-files/" + draft.source + "?preview=1"}
              onError={() => setMediaError(true)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false);
                setTime(length);
              }}
            >
              <track kind="captions" />
            </video>
            {pos && style && captionWords.length > 0 && (
              <figcaption
                className={`absolute bottom-3 rounded px-2 text-center font-semibold ${style === "clean-box" ? "bg-black/80 text-white" : style === "bold-yellow" ? "text-yellow-300 drop-shadow" : "text-white drop-shadow"}`}
              >
                {captionWords.map((word) => {
                  const current =
                    word.startSec * 1000 <= pos.source &&
                    word.endSec * 1000 > pos.source;
                  if (style === "one-word" && !current) return null;
                  const highlight =
                    style === "sentence-highlight"
                      ? word.startSec * 1000 <= pos.source
                      : current;
                  const color =
                    highlight && style === "word-box"
                      ? "rounded bg-black/80"
                      : highlight &&
                          (style === "word-highlight" ||
                            style === "sentence-highlight")
                        ? "text-yellow-300"
                        : "";
                  return (
                    <span
                      key={`${word.startSec}/${word.endSec}/${word.text}`}
                      className={color}
                    >
                      {word.text}{" "}
                    </span>
                  );
                })}
              </figcaption>
            )}
          </figure>
          {mediaError && <p role="status">{t("timeline.codec")}</p>}
          {!duration && !error && <p role="status">{t("vedit.loading")}</p>}
          <section aria-label={t("timeline.track")} className="space-y-2">
            <header className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className={button}
                disabled={!enabled || !segments.length || !playable}
                onClick={toggle}
              >
                {t(playing ? "timeline.pause" : "timeline.play")}
              </button>
              <output>
                {stamp(time)} / {stamp(length)}
              </output>
              <label>
                {t("timeline.zoom")}{" "}
                <select value={zoom} onChange={(e) => setZoom(+e.target.value)}>
                  {[1, 2, 4, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={snap}
                  onChange={(e) => setSnap(e.target.checked)}
                />{" "}
                {t("timeline.snap")}
              </label>
            </header>
            <section className="overflow-x-auto">
              <section style={{ width: zoom * 100 + "%" }}>
                <input
                  aria-label={t("timeline.time")}
                  disabled={!enabled || !segments.length}
                  className="w-full"
                  type="range"
                  min={0}
                  max={length}
                  step={1}
                  value={time}
                  onChange={(e) => {
                    player.current?.pause();
                    seek(+e.target.value, true);
                  }}
                />
                <section className="relative flex gap-px">
                  <i
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-current"
                    style={{ left: `${length ? (100 * time) / length : 0}%` }}
                  />
                  {segments.map((s, i) => (
                    <button
                      type="button"
                      key={s.start}
                      title={stamp(s.start) + " / " + stamp(s.end)}
                      aria-pressed={i === pos?.index}
                      className={
                        button +
                        " min-w-0 overflow-hidden aria-pressed:ring-2 aria-pressed:ring-inset"
                      }
                      style={{ flex: s.end - s.start }}
                      onClick={() =>
                        seek(
                          segments
                            .slice(0, i)
                            .reduce((n, v) => n + v.end - v.start, 0),
                        )
                      }
                    >
                      {t("timeline.clip")} {i + 1}
                    </button>
                  ))}
                </section>
              </section>
            </section>
            {!segments.length && <p role="status">{t("timeline.empty")}</p>}
            <section className="flex flex-wrap gap-2">
              <button
                type="button"
                className={button}
                disabled={!enabled || !canSplit}
                onClick={split}
              >
                {t("timeline.split")}
              </button>
              {(["trimIn", "trimOut"] as const).map((kind) => (
                <button
                  type="button"
                  className={button}
                  key={kind}
                  disabled={!enabled || !canSplit}
                  onClick={() =>
                    pos &&
                    segment &&
                    act({
                      type: "trim",
                      index: pos.index,
                      start: kind === "trimIn" ? pos.source : segment.start,
                      end: kind === "trimOut" ? pos.source : segment.end,
                    })
                  }
                >
                  {t(`timeline.${kind}`)}
                </button>
              ))}
              <button
                type="button"
                className={button}
                disabled={!enabled || !pos}
                onClick={remove}
              >
                {t("timeline.delete")}
              </button>
              <button
                type="button"
                className={button}
                disabled={!enabled || !history.cursor}
                onClick={() => act("undo")}
              >
                {t("timeline.undo")}
              </button>
              <button
                type="button"
                className={button}
                disabled={
                  !enabled || history.cursor === history.operations.length
                }
                onClick={() => act("redo")}
              >
                {t("timeline.redo")}
              </button>
            </section>
          </section>
          <section className="space-y-2">
            <label>
              {t("vedit.style")}{" "}
              <select
                disabled={!enabled || !lines.length}
                value={style ?? ""}
                onChange={(e) =>
                  act({
                    type: "captions",
                    style: captionStyle.safeParse(e.target.value).data ?? null,
                  })
                }
              >
                <option value="">{t("vedit.none")}</option>
                {captionStyle.options.map((s) => (
                  <option key={s} value={s}>
                    {t(`vedit.${s}`)}
                  </option>
                ))}
              </select>
            </label>
            {!lines.length ? (
              <p>{t("vedit.needTiming")}</p>
            ) : (
              <details>
                <summary>{t("vedit.shortTitle")}</summary>
                <section className="flex flex-wrap items-center gap-3">
                  {(["first", "last"] as const).map((k) => (
                    <label className="min-w-0 max-w-full" key={k}>
                      {t(`vedit.${k}`)}{" "}
                      <select
                        className="max-w-full"
                        value={k === "first" ? first : last}
                        onChange={(e) => {
                          const i = +e.target.value;
                          if (k === "first") {
                            setFirst(i);
                            setLast(Math.max(last, i));
                          } else setLast(i);
                        }}
                      >
                        {lines.map((l, i) => (
                          <option
                            key={l.start}
                            value={i}
                            disabled={k === "last" && i < first}
                          >
                            {i + 1}. {l.text}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <label>
                    {t("vedit.layout")}{" "}
                    <select
                      value={layout}
                      onChange={(e) =>
                        setLayout(e.target.value as typeof layout)
                      }
                    >
                      {(["blur", "crop"] as const).map((s) => (
                        <option key={s} value={s}>
                          {t(`vedit.${s}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {t("vedit.platform")}{" "}
                    <select
                      value={platform}
                      onChange={(e) =>
                        setPlatform(e.target.value as typeof platform)
                      }
                    >
                      {["shorts", "reels", "tiktok"].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className={button}
                    disabled={!enabled || !pos}
                    onClick={() =>
                      act({
                        type: "short",
                        start: Math.round(lines[first]!.start * 1000),
                        end: Math.min(
                          duration,
                          Math.round(lines[last]!.end * 1000),
                        ),
                        layout,
                        platform,
                      })
                    }
                  >
                    {t("timeline.short")}
                  </button>
                </section>
              </details>
            )}
          </section>
          <button
            type="button"
            className={button}
            disabled={!enabled || !draft.history || !pos}
            onClick={() => act("export")}
          >
            {t("timeline.export")}
          </button>
          {job && (
            <ul>
              <EditVersion
                key={job}
                job={{ id: job, status: "queued", operation: "video_timeline" }}
                created
              />
            </ul>
          )}
        </>
      )}
      {error && (
        <p role="alert">
          {t("vedit.unavailable")}{" "}
          <button type="button" onClick={() => location.reload()}>
            {t("timeline.reload")}
          </button>
        </p>
      )}
    </ToolPage>
  );
}
