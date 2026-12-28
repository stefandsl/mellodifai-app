"use client";
import { captionStyle, lyricWordRange, timedWords } from "@mellodifai/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  cancelVideoEdit,
  listVideoEdits,
  readVideoEdit,
  requestVideoEdit,
} from "@/app/actions/video-edits";
import { useLocale } from "@/components/locale-provider";
import { mediaUrl } from "@/lib/media";
import { type Clip, hasEditSource } from "@/lib/studio/clips";
import { type StudioKey, st } from "@/lib/studio/i18n";
import { useVideoStudio } from "@/store/video-studio";
import { Section } from "./style-tab";

const button =
  "min-h-10 rounded-xl bg-[var(--surface-2)] px-3 text-sm font-semibold hover:bg-[var(--surface-glass-hover)] disabled:opacity-40";
type Job = { id: string; operation: string; status: EditState["status"] };
type EditState = NonNullable<Awaited<ReturnType<typeof readVideoEdit>>>;
function download(path: string, name: string) {
  return mediaUrl(path) + "?download=" + encodeURIComponent(name);
}
export function EditVersion({ job, created }: { job: Job; created: boolean }) {
  const lang = useLocale();
  const [state, setState] = useState<EditState | null>(null);
  const [error, setError] = useState<StudioKey | null>(null);
  const [expanded, setExpanded] = useState(created);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    if (!expanded && !created) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function read() {
      try {
        const next = await readVideoEdit(job.id);
        if (!live) return;
        if (!next) throw Error();
        failures = 0;
        setState(next);
        if (next.status === "queued" || next.status === "running")
          timer = setTimeout(read, 1500);
      } catch {
        if (!live) return;
        failures++;
        if (failures < 3) timer = setTimeout(read, 1500 * 2 ** failures);
        else setError("vedit.unavailable");
      }
    }
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [job.id, expanded, created]);
  const files = state?.files;
  const title =
    job.operation === "video_short"
      ? st(lang, "vedit.shortTitle")
      : st(
          lang,
          job.operation === "video_export_interchange"
            ? "vedit.export"
            : job.operation === "video_captions"
              ? "vedit.captions"
              : "vedit.video",
        );
  return (
    <li className="space-y-2 border-t border-[var(--hairline)] py-2 text-sm">
      <strong>{title}</strong>
      {!expanded && !created && (
        <button
          className={button}
          type="button"
          onClick={() => setExpanded(true)}
        >
          {st(lang, "vedit.details")}
        </button>
      )}
      {(!state || state.status !== "done") && (
        <p role="status">
          {st(
            lang,
            state
              ? `vedit.${state.status === "failed" && state.reason ? state.reason : state.status}`
              : `vedit.${job.status}`,
          )}{" "}
          {state?.status === "running" && state.progress !== null
            ? Math.round(state.progress * 100) + "%"
            : null}
        </p>
      )}
      {(state?.status === "queued" || state?.status === "running") && (
        <button
          type="button"
          className={button}
          disabled={cancelling}
          onClick={async () => {
            setCancelling(true);
            try {
              const result = await cancelVideoEdit(job.id);
              if (!result.ok) throw Error();
            } catch {
              setError("vedit.requestError");
              setCancelling(false);
            }
          }}
        >
          {st(lang, "vedit.cancel")}
        </button>
      )}
      {error && <p role="alert">{st(lang, error)}</p>}
      {files && (
        <section className="flex flex-wrap gap-3">
          <a
            className="underline"
            download
            href={download(
              files.download_path,
              files.interchange_path ? "source.mp4" : "video.mp4",
            )}
          >
            {st(
              lang,
              files.interchange_path ? "vedit.source" : "vedit.download",
            )}
          </a>
          {files.interchange_path && (
            <a
              className="underline"
              download
              href={download(
                files.interchange_path,
                files.interchange_path.endsWith(".fcpxml")
                  ? "edit.fcpxml"
                  : "edit.xml",
              )}
            >
              XML
            </a>
          )}
          {files.subtitle_path && (
            <a
              className="underline"
              download
              href={download(files.subtitle_path, "edit.srt")}
            >
              SRT
            </a>
          )}
          {files.warnings.map((warning) => (
            <p role="status" key={warning}>
              {st(lang, `vedit.${warning}`)}
            </p>
          ))}
          {files.interchange_path && <p>{st(lang, "vedit.sourceHint")}</p>}
        </section>
      )}
    </li>
  );
}

function Choice({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  change: (v: string) => void;
}) {
  return (
    <label className="block min-w-0 text-xs text-[var(--fg-muted)]">
      {label}
      <select
        value={value}
        onChange={(e) => change(e.target.value)}
        className="mt-1 block min-h-10 w-full rounded-xl bg-[var(--surface-2)] px-2 text-sm text-[var(--fg)]"
      >
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

export function EditTab({ clip }: { clip: Clip }) {
  const lang = useLocale();
  const close = useVideoStudio((s) => s.close);
  const timing = clip.takes.find((t) => t.id === clip.chosenTakeId)?.timing;
  const words = timedWords(timing);
  const lines = (timing?.lines ?? []).flatMap((line, i) =>
    words[i]?.length
      ? [[String(i + 1), `${i + 1}. ${line.text}`] as const]
      : [],
  );
  const [first, setFirst] = useState(lines[0]?.[0] ?? "");
  const [last, setLast] = useState(lines[0]?.[0] ?? "");
  const [platform, setPlatform] = useState("shorts");
  const [layout, setLayout] = useState("blur");
  const [style, setStyle] = useState("clean-box");
  const [shortStyle, setShortStyle] = useState("none");
  const [format, setFormat] = useState("fcpxml");
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const range = lyricWordRange(words, Number(first), Number(last));
  useEffect(() => {
    let live = true;
    setJobs(null);
    listVideoEdits(clip.id, page)
      .then((rows) => {
        if (!rows) throw Error();
        if (live) {
          setJobs(rows.jobs);
          setMore(rows.more);
        }
      })
      .catch(() => {
        if (live) setError(st(lang, "vedit.unavailable"));
      });
    return () => {
      live = false;
    };
  }, [clip.id, lang, page]);
  async function submit(
    op: Parameters<typeof requestVideoEdit>[0],
    params: Record<string, unknown>,
  ) {
    setBusy(true);
    setError("");
    try {
      const result = await requestVideoEdit(op, {
        version_id: clip.id,
        ...params,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.id) {
        const id = result.id;
        setCreated(id);
        setPage(0);
        if ((jobs?.length ?? 0) >= 10) setMore(true);
        setJobs((previous) => [
          { id, operation: op, status: "queued" },
          ...(previous ?? []).filter((job) => job.id !== id).slice(0, 9),
        ]);
      } else {
        setPage(0);
        const rows = await listVideoEdits(clip.id);
        if (rows) {
          setJobs(rows.jobs);
          setMore(rows.more);
        }
      }
    } catch {
      setError(st(lang, "vedit.requestError"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-5">
      {hasEditSource(clip) ? (
        <>
          <Link
            className={button + " inline-flex items-center"}
            onClick={close}
            href={`/timeline/${clip.id}`}
          >
            {st(lang, "timeline.title")}
          </Link>
          <Section title={st(lang, "vedit.style")}>
            <Choice
              label={st(lang, "vedit.style")}
              value={style}
              change={setStyle}
              options={captionStyle.options.map((id) => [
                id,
                st(lang, `vedit.${id}`),
              ])}
            />
            {!lines.length ? (
              <p>{st(lang, "vedit.needTiming")}</p>
            ) : (
              timing?.lines.some((line) => !line.words?.length) && (
                <p className="text-xs text-[var(--fg-muted)]">
                  {st(lang, "vedit.lineTiming")}
                </p>
              )
            )}
            <button
              type="button"
              className={button}
              disabled={busy || !jobs || !lines.length}
              onClick={() => submit("video_captions", { style })}
            >
              {st(lang, "vedit.captions")}
            </button>
          </Section>
          <Section title={st(lang, "vedit.short")}>
            <p className="text-xs">{st(lang, "vedit.shortInfo")}</p>
            <Choice
              label={st(lang, "vedit.shortStyle")}
              value={shortStyle}
              change={setShortStyle}
              options={[
                ["none", st(lang, "vedit.none")],
                ...captionStyle.options.map(
                  (id) => [id, st(lang, `vedit.${id}`)] as const,
                ),
              ]}
            />
            <Choice
              label={st(lang, "vedit.first")}
              value={first}
              options={lines}
              change={(v) => {
                setFirst(v);
                if (+v > +last) setLast(v);
              }}
            />
            <Choice
              label={st(lang, "vedit.last")}
              value={last}
              options={lines.filter(([n]) => +n >= +first)}
              change={setLast}
            />
            <Choice
              label={st(lang, "vedit.platform")}
              value={platform}
              change={setPlatform}
              options={[
                ["shorts", "Shorts"],
                ["reels", "Reels"],
                ["tiktok", "TikTok"],
              ]}
            />
            <Choice
              label={st(lang, "vedit.layout")}
              value={layout}
              change={setLayout}
              options={[
                ["blur", st(lang, "vedit.blur")],
                ["crop", st(lang, "vedit.crop")],
              ]}
            />
            <button
              type="button"
              className={button}
              disabled={busy || !jobs || !range}
              onClick={() =>
                submit("video_short", {
                  first_line: Number(first),
                  last_line: Number(last),
                  platform,
                  layout,
                  style: shortStyle,
                })
              }
            >
              {st(lang, "vedit.short")}
            </button>
          </Section>
          <Section title={st(lang, "vedit.export")}>
            <Choice
              label={st(lang, "vedit.format")}
              value={format}
              change={setFormat}
              options={[
                ["fcpxml", "DaVinci Resolve · FCPXML 1.10"],
                ["xmeml", "Premiere Pro · FCP7 XML"],
              ]}
            />
            <button
              type="button"
              className={button}
              disabled={busy || !jobs || !lines.length}
              onClick={() => submit("video_export_interchange", { format })}
            >
              {st(lang, "vedit.export")}
            </button>
          </Section>
        </>
      ) : (
        <p role="status">{st(lang, "vedit.missingSource")}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <Section title={st(lang, "vedit.history")}>
        {page > 0 && (
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => setPage(page - 1)}
          >
            {st(lang, "vedit.previous")}
          </button>
        )}
        {jobs && more && (
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => setPage(page + 1)}
          >
            {st(lang, "vedit.next")}
          </button>
        )}
        {jobs?.length ? (
          <ul>
            {jobs.map((job) => (
              <EditVersion
                key={job.id}
                job={job}
                created={job.id === created}
              />
            ))}
          </ul>
        ) : (
          <p>{st(lang, jobs ? "vedit.empty" : "vedit.loading")}</p>
        )}
      </Section>
    </section>
  );
}
