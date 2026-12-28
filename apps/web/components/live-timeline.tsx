"use client";
import {
  type JobStatus,
  type Stage,
  t,
  type VersionStatus,
} from "@mellodifai/shared";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  jobEventReader,
  jobEventsWatch,
  type TimelineSnapshot,
  timelineWatch,
} from "@/lib/live/cursors";
import { FAST_MS, watch } from "@/lib/live/poller";
import { refreshStudioConfirmed } from "@/lib/studio/refresh";
import { createClient } from "@/lib/supabase/browser";
import { jobStatusLine, timelineRows } from "@/lib/timeline";
import { ErrorDetails } from "./error-details";
import { useLocale } from "./locale-provider";

// Events kept per job, so a busy job cannot discard another job's last status line.
const KEEP = 200;
const RETRY_DELAY_MS = 2 * FAST_MS;

export type TimelineJob = {
  id: string;
  version_id: string;
  stage: Stage;
  status: JobStatus;
  created_at: string;
  error?: string | null;
  not_before?: string | null;
};
export type TimelineEvent = {
  id: number;
  job_id: string;
  message: string;
  progress: number | null;
};
// The workspace enables a new render only after the last active job finishes.
function refreshState(status: VersionStatus | null, jobs: TimelineJob[]) {
  return (status === "video_review" ||
    status === "approved" ||
    status === "published") &&
    jobs.some((job) => job.status === "running" || job.status === "queued")
    ? (`${status}_busy` as const)
    : status;
}

export function LiveTimeline({
  versionId,
  status,
  initialJobs,
  initialEvents,
}: {
  versionId: string;
  status: VersionStatus;
  initialJobs: TimelineJob[];
  initialEvents: TimelineEvent[];
}) {
  const [jobs, setJobs] = useState(initialJobs);
  const [events, setEvents] = useState(initialEvents);
  const lang = useLocale();
  const serverState = refreshState(status, initialJobs);
  const lastRefresh = useRef<{
    versionId: string;
    status: ReturnType<typeof refreshState>;
    retryAt: number | null;
  }>({
    versionId,
    status: serverState,
    retryAt: null,
  });
  useEffect(() => {
    setJobs(initialJobs);
    setEvents(initialEvents);
  }, [initialJobs, initialEvents]);
  useEffect(() => {
    // Stale server props for a deleted version can arrive after its final poll.
    if (
      lastRefresh.current.versionId !== versionId ||
      lastRefresh.current.status !== null
    )
      lastRefresh.current = { versionId, status: serverState, retryAt: null };
  }, [serverState, versionId]);
  const show = useEffectEvent(
    (snapshot: TimelineSnapshot, { initial }: { initial: boolean }) => {
      if (snapshot.status !== null) setJobs(snapshot.jobs);
      const previous = lastRefresh.current;
      const state = refreshState(snapshot.status, snapshot.jobs);
      const retry = state === previous.status;
      // The first read after a server render checks what actually committed.
      // A previous action may have settled while the page still showed review.
      const staleRender = initial && state !== null && state !== serverState;
      if (
        retry &&
        ((!staleRender &&
          (previous.retryAt === null || Date.now() < previous.retryAt)) ||
          document.visibilityState === "hidden")
      )
        return;
      const delivery: typeof previous = {
        versionId,
        status: state,
        retryAt: null,
      };
      lastRefresh.current = delivery;
      // Keep delivering job changes and coalescing later status transitions
      // while Next holds this request. A stale completion only updates its own record.
      void refreshStudioConfirmed().then((delivered) => {
        // A settled action can precede the matching server render. Matching
        // props replace this record during the grace period and cancel its retry.
        const staleAtSend = state !== null && state !== serverState;
        if (!retry && (!delivered || staleAtSend))
          delivery.retryAt = Date.now() + RETRY_DELAY_MS;
      });
    },
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: new server data restarts the watch, so a value read before that data cannot stay on screen.
  useEffect(
    () =>
      watch(
        {
          ...timelineWatch(createClient(), versionId),
          repeatMs: () =>
            lastRefresh.current.retryAt !== null ? RETRY_DELAY_MS : undefined,
        },
        show,
      ),
    [versionId, initialJobs, status],
  );
  const ids = jobs
    .map((j) => j.id)
    .sort()
    .join(",");
  // Reconcile from zero when a job finishes, including events committed before its status.
  const finalJobs = jobs
    .filter((job) => ["done", "failed", "cancelled"].includes(job.status))
    .map((job) => job.id)
    .sort()
    .join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: new server data restarts the watch, so a value read before that data cannot stay on screen.
  useEffect(() => {
    if (!ids) return;
    let active = true;
    const controller = new AbortController();
    const db = createClient();
    const jobIds = ids.split(",");
    const read = jobEventReader(db, jobIds);
    const stop = watch(jobEventsWatch(db, jobIds), async (cursor) => {
      const fresh = await read(cursor, controller.signal);
      if (active) {
        setEvents((old) => {
          const merged = new Map([...old, ...fresh].map((e) => [e.id, e]));
          const sorted = [...merged.values()].sort((a, b) => a.id - b.id);
          return jobIds.flatMap((id) =>
            sorted.filter((event) => event.job_id === id).slice(-KEEP),
          );
        });
      }
    });
    return () => {
      active = false;
      controller.abort();
      stop();
    };
  }, [ids, initialEvents, finalJobs]);
  if (jobs.length === 0)
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        {t(lang, "pipeline.imported")}
      </p>
    );
  return (
    <ol className="space-y-3 border-l pl-5">
      {timelineRows(jobs).map(({ job, superseded }) => {
        if (superseded)
          return (
            <li key={job.id} className="text-sm text-muted-foreground">
              <p>{t(lang, `stage.${job.stage}`)}</p>
              <p>{t(lang, "job.superseded")}</p>
            </li>
          );
        const line = jobStatusLine(job, events);
        return (
          <li key={job.id}>
            <p>{t(lang, `stage.${job.stage}`)}</p>
            {job.stage === "publish" &&
              job.status === "queued" &&
              job.not_before &&
              Date.parse(job.not_before) > Date.now() && (
                <p suppressHydrationWarning>
                  {t(lang, "publish.quotaWait").replace(
                    "{time}",
                    new Date(job.not_before).toLocaleString(lang),
                  )}
                </p>
              )}
            <p className="text-sm text-muted-foreground">
              {[
                t(lang, `job.${job.status}`),
                line.progress != null && `${line.progress}%`,
                line.message,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {line.details && <ErrorDetails text={line.details} />}
          </li>
        );
      })}
    </ol>
  );
}
