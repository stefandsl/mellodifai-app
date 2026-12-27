import {
  normalizeVisualizerParams,
  type VisualizerAspect,
  type VisualizerParams,
} from "@mellodifai/shared";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { Clip, VisualizerVideo } from "@/lib/studio/clips";
import { useKnownClips } from "./details";

export type StudioTab = "preset" | "style" | "text" | "effects" | "edit";

export type SettledAttempt = {
  requestedAt?: string | null;
};

export type SettledEntry = true | SettledAttempt;

export const MAX_SETTLED_JOBS = 64;

const ACTIVE_STATUSES = new Set<string>(["queued", "running"]);

// A render started from this browser: the watcher toasts when it finishes or fails.
export type WatchedRender = {
  jobId: string;
  clipId: string;
  title: string;
  aspect: VisualizerAspect;
  params: VisualizerParams;
  // What the watcher last read of the job.
  status?: "queued" | "running";
  pct?: number | null;
  queue?: number | null;
};

type State = {
  open: boolean;
  // The song the studio renders, or "setup": choosing the look of the next songs (Create).
  clip: Clip | null;
  setup: boolean;
  tab: StudioTab;
  // The look on screen; the last one is remembered in this browser.
  params: VisualizerParams;
  watched: WatchedRender[];
  // Jobs already settled in this session so stale RSC props do not re-watch them
  // before the follow-up refresh arrives. Keyed by jobId with the settled attempt's
  // timestamps so a fresh request reusing the same job row is watched immediately.
  settled: Record<string, SettledEntry>;
};

type Actions = {
  openFor: (clip: Clip) => void;
  openSetup: () => void;
  close: () => void;
  setTab: (tab: StudioTab) => void;
  update: (change: (params: VisualizerParams) => VisualizerParams) => void;
  watch: (render: WatchedRender) => void;
  unwatch: (jobId: string, attempt?: SettledAttempt) => void;
  clearSettled: (jobId: string) => void;
  reconcileSettled: (clips: Clip[]) => void;
  report: (
    jobId: string,
    live: Pick<WatchedRender, "status" | "pct" | "queue">,
  ) => void;
};

function parseIsoTimestamp(
  value: string | null | undefined,
): [number, string] | null {
  if (!value) return null;
  const normalized = value.trim().replace(" ", "T");
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) return null;
  const frac = /:\d\d\.(\d+)/u.exec(normalized)?.[1] ?? "";
  return [ms, frac.slice(3, 9).padEnd(6, "0")];
}

function compareTimestamps(
  a: string | null | undefined,
  b: string | null | undefined,
): number | null {
  const left = parseIsoTimestamp(a);
  const right = parseIsoTimestamp(b);
  if (!left || !right) return null;
  if (left[0] !== right[0]) return left[0] - right[0];
  return left[1] === right[1] ? 0 : left[1] > right[1] ? 1 : -1;
}

function isSettledEntry(
  entry: SettledEntry | undefined,
  video: Pick<VisualizerVideo, "requestedAt"> | undefined,
): boolean {
  if (!entry) return false;
  if (entry === true) return true;
  const cmp = compareTimestamps(video?.requestedAt, entry.requestedAt);
  return cmp === null || cmp <= 0;
}

export function isVisualizerSettled(
  settled: Record<string, SettledEntry>,
  video:
    | Pick<VisualizerVideo, "jobId" | "requestedAt" | "startedAt">
    | undefined,
): boolean {
  if (!video?.jobId) return false;
  return isSettledEntry(settled[video.jobId], video);
}

function pruneSettled(
  settled: Record<string, SettledEntry>,
  clips: Iterable<Clip>,
): Record<string, SettledEntry> {
  if (Object.keys(settled).length === 0) return settled;
  let cleared: Set<string> | null = null;
  for (const clip of clips) {
    for (const item of clip.visualizers ?? []) {
      const id = item.jobId;
      const entry = id ? settled[id] : undefined;
      if (!id || !entry) continue;
      // A terminal row may disappear and expose an older dialog snapshot.
      // Only a strictly newer request supersedes a timestamped entry.
      const superseded =
        entry === true
          ? !item.status || !ACTIVE_STATUSES.has(item.status)
          : !isSettledEntry(entry, item);
      if (superseded) {
        cleared ??= new Set();
        cleared.add(id);
      }
    }
  }
  if (!cleared) return settled;
  const next: Record<string, SettledEntry> = {};
  for (const [id, entry] of Object.entries(settled)) {
    if (!cleared.has(id)) next[id] = entry;
  }
  return next;
}

// The look a song opens with: the one its last render of that aspect used (so a re-render
// starts from it), else the last look used in this browser.
export function lookFor(clip: Clip, last: VisualizerParams): VisualizerParams {
  const own = clip.visualizers?.find((item) => item.aspect === last.aspect);
  return own ? normalizeVisualizerParams(own.params) : last;
}

export const useVideoStudio = create<State & Actions>()(
  persist(
    (set, get) => ({
      open: false,
      clip: null,
      setup: false,
      tab: "preset",
      params: normalizeVisualizerParams(null),
      watched: [],
      settled: {},
      openFor: (clip) =>
        set((s) => ({
          open: true,
          clip,
          setup: false,
          params: lookFor(clip, get().params),
          settled: pruneSettled(s.settled, [clip]),
        })),
      openSetup: () => set({ open: true, clip: null, setup: true }),
      close: () => set({ open: false }),
      setTab: (tab) => set({ tab }),
      update: (change) =>
        set((s) => ({ params: normalizeVisualizerParams(change(s.params)) })),
      watch: (render) =>
        set((s) => {
          const { [render.jobId]: _cleared, ...rest } = s.settled;
          return {
            watched: [
              ...s.watched.filter((item) => item.jobId !== render.jobId),
              render,
            ],
            settled: rest,
          };
        }),
      report: (jobId, live) =>
        set((s) => ({
          watched: s.watched.map((item) =>
            item.jobId === jobId ? { ...item, ...live } : item,
          ),
        })),
      unwatch: (jobId, attempt) =>
        set((s) => {
          const entry: SettledEntry = attempt?.requestedAt
            ? { requestedAt: attempt.requestedAt }
            : true;
          const { [jobId]: _existing, ...rest } = s.settled;
          const next: Record<string, SettledEntry> = {
            ...rest,
            [jobId]: entry,
          };
          const keys = Object.keys(next);
          while (keys.length > MAX_SETTLED_JOBS) {
            const oldest = keys.shift();
            if (oldest) delete next[oldest];
          }
          return {
            watched: s.watched.filter((item) => item.jobId !== jobId),
            settled: next,
          };
        }),
      clearSettled: (jobId) =>
        set((s) => {
          if (!s.settled[jobId]) return s;
          const { [jobId]: _cleared, ...rest } = s.settled;
          return { settled: rest };
        }),
      reconcileSettled: (clips) =>
        set((s) => {
          const next = pruneSettled(s.settled, clips);
          return next === s.settled ? s : { settled: next };
        }),
    }),
    {
      name: "mellodifai-video-studio",
      version: 1,
      // Loaded after hydration (VideoStudio), so the first client render matches the server's.
      skipHydration: true,
      partialize: (state) => ({
        params: state.params,
        watched: state.watched,
      }),
      merge: (saved, current) => {
        const value = (saved ?? {}) as { params?: unknown; watched?: unknown };
        return {
          ...current,
          params: normalizeVisualizerParams(value.params),
          watched: Array.isArray(value.watched)
            ? (value.watched as WatchedRender[]).filter(
                (item) =>
                  item &&
                  typeof item.jobId === "string" &&
                  typeof item.clipId === "string",
              )
            : [],
        };
      },
    },
  ),
);

// Clear settled flags whenever fresh clips arrive, whether the Video Studio dialog
// is open or closed. Unseen entries stay bounded by MAX_SETTLED_JOBS.
useKnownClips.subscribe((state) => {
  const studio = useVideoStudio.getState();
  if (Object.keys(studio.settled).length === 0) return;
  studio.reconcileSettled(Object.values(state.known));
});
