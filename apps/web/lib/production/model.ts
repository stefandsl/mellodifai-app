// Public view of the studio. The private file index never crosses the server boundary.
import { z } from "zod";

export type Language = "it" | "en";
export const keySchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,80}$/);
export const localeSchema = z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/);
export type Line = {
  id: string;
  section: string;
  text: string;
  start?: number;
  end?: number;
  wordOrderWarning?: boolean;
};
export type Scene = {
  id: string;
  label: string;
  time: number;
  start?: number;
  end?: number;
  lineId?: string;
  wordId?: string;
  word?: string;
  image?: string;
  direction?: string;
  versions?: { label: string; note: string; video: string }[];
};
export type Question = {
  id: string;
  prompt: string;
  scene?: string;
  options: {
    id: string;
    label: string;
    note: string;
    recommended: boolean;
    credits?: number;
  }[];
};
export type Metrics = {
  duration: number;
  width: number;
  height: number;
  lufs: number | null;
  peak: number | null;
  audio: boolean;
  decoded: boolean;
  timingDelta?: number;
};
export type Recording = {
  id: string;
  title: string;
  audio?: string;
  video?: string;
  short?: string;
  cover?: string;
  waveform: number[];
  metrics?: Metrics;
  lines: Line[];
  scenes: Scene[];
  story?: "draft" | "custom";
  motion?: {
    id: string;
    checks: { time: number; ssim: number }[];
    frames: Scene[];
  };
  upload?: { privacy: string; date: string };
  releaseTitle?: string;
};
export type Source = {
  projectId: string;
  href: string;
  status: string;
  queue: number | null;
  chosen: string | null;
};
export type Edition = {
  id: string;
  fingerprint: string;
  title: string;
  locale: string;
  region?: string;
  thumbnail?: string;
  concept?: string;
  timeZone?: string;
  template: string;
  style?: string;
  lyrics: string;
  credits?: string;
  recordings: Recording[];
  questions: Question[];
  samples?: { line: string; urls: string[] }[];
  source?: Source;
  // Recorded upload dates are evidence about the upload, never a live privacy check.
  resultId?: string;
};
export type Family = {
  id: string;
  title: string;
  concept: string;
  editions: Edition[];
};
export type Result = {
  id: string;
  title: string;
  language: string;
  format: "short" | "long";
  week: number | null;
  retention: number | null;
  subscribers: number | null;
};
export type Catalog = {
  schema: 1;
  generatedAt: string;
  families: Family[];
  results: Result[];
  measuredAt?: string;
};

const note = z.string().trim().min(1).max(1500);
const short = z.string().trim().min(1).max(140);
const lyrics = z.string().trim().max(14000);
const ids = z.string().min(1).max(96);
const annotation = z.object({
  id: z.string().uuid(),
  target: z.enum(["voice", "screen", "scene", "general"]),
  recording: ids.optional(),
  anchor: ids.optional(),
  time: z.number().min(0).max(86400).optional(),
  quote: z.string().max(300),
  text: note,
  at: z.string(),
  done: z.boolean(),
});
export type Annotation = z.infer<typeof annotation>;
const releaseSheet = z.object({
  title: z.string().trim().min(1).max(100),
  provenance: z.string().trim().max(1000),
  playlist: z.string().trim().max(120),
  slot: z.string().regex(/^(?:\d{4}-\d\d-\d\dT\d\d:\d\d)?$/),
});
const review = z.object({
  fingerprint: ids,
  lyrics: lyrics.optional(),
  lyricsApproved: z.boolean().optional(),
  take: ids.optional(),
  reviewer: short.optional(),
  approved: ids.optional(),
  answers: z.record(ids, ids).default({}),
  samples: z.record(ids, z.number().int().nonnegative()).default({}),
  notes: z.array(annotation).max(500).default([]),
  releases: z.record(keySchema, releaseSheet).default({}),
  linkedProject: z.string().uuid().optional(),
});
export type Review = z.infer<typeof review>;
const idea = z.object({
  title: short,
  locale: localeSchema,
  concept: note,
  lyrics,
  family: keySchema.optional(),
});
export type Idea = z.infer<typeof idea>;
export const workspaceSchema = z.object({
  revision: z.number().int().nonnegative(),
  ideas: z.array(idea.extend({ id: z.string().uuid() })).max(300),
  reviews: z.record(keySchema, review),
});
export type Workspace = z.infer<typeof workspaceSchema>;
export const emptyWorkspace = (): Workspace => ({
  revision: 0,
  ideas: [],
  reviews: {},
});
export const changeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("idea"), idea }),
  z.object({
    type: z.literal("lyrics"),
    text: lyrics.refine((t) => t.length > 0),
    approve: z.boolean(),
  }),
  z.object({ type: z.literal("take"), id: ids.nullable() }),
  z.object({ type: z.literal("reviewer"), name: short }),
  z.object({ type: z.literal("approve"), id: ids.nullable() }),
  z.object({ type: z.literal("answer"), question: ids, value: ids }),
  z.object({
    type: z.literal("sample"),
    line: ids,
    index: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("annotate"),
    target: annotation.shape.target,
    recording: ids.optional(),
    anchor: ids.optional(),
    time: annotation.shape.time,
    text: note,
  }),
  z.object({
    type: z.literal("resolve"),
    id: z.string().uuid(),
    done: z.boolean(),
  }),
  releaseSheet.extend({
    type: z.literal("release"),
    recording: keySchema.optional(),
  }),
  z.object({ type: z.literal("link"), project: z.string().uuid() }),
  z.object({ type: z.literal("rebase") }),
]);
export type Change = z.infer<typeof changeSchema>;
export const requestSchema = z.object({
  revision: z.number().int().nonnegative(),
  edition: keySchema.optional(),
  fingerprint: ids.optional(),
  change: changeSchema,
});

export function reviewOf(edition: Edition, state: Workspace): Review {
  return (
    state.reviews[edition.id] ?? {
      fingerprint: edition.fingerprint,
      notes: [],
      answers: {},
      samples: {},
      releases: {},
    }
  );
}

export function lineList(text: string): Line[] {
  let section = "";
  const result: Line[] = [];
  for (const raw of text.split(/\r?\n/u)) {
    const value = raw.trim();
    if (!value) continue;
    if (/^\[.+\]$/u.test(value)) {
      section = value.slice(1, -1);
      continue;
    }
    result.push({ id: `draft-${result.length + 1}`, text: value, section });
  }
  return result;
}

export function withIdeas(families: Family[], state: Workspace): Family[] {
  const all = families.map((f) => ({ ...f, editions: [...f.editions] }));
  for (const item of state.ideas) {
    const edition: Edition = {
      id: item.id,
      fingerprint: item.id,
      title: item.title,
      locale: item.locale,
      template: "",
      lyrics: item.lyrics,
      concept: item.concept,
      recordings: [],
      questions: [],
    };
    const group = all.find((g) => g.id === item.family);
    if (group) group.editions.push(edition);
    else
      all.push({
        id: item.id,
        title: item.title,
        concept: item.concept,
        editions: [edition],
      });
  }
  return all;
}

export function requiresNative(edition: Edition): boolean {
  return !["it", "en", "ru", "ro"].includes(edition.locale.split("-")[0]);
}
export function needsTake(e: Edition, r: Review) {
  return e.recordings.length > 1 && !(e.source?.chosen ?? r.take);
}
export function audioChecks(m?: Metrics) {
  return {
    loudness: m?.lufs == null ? null : m.lufs >= -15 && m.lufs <= -13,
    peak: m?.peak == null ? null : m.peak <= -1,
    duration: m?.timingDelta == null ? null : m.timingDelta <= 0.5,
  };
}
export function audioPick(e: Edition) {
  if (e.recordings.length < 2) return;
  const good = e.recordings.filter((t) => {
    const qa = audioChecks(t.metrics);
    return qa.loudness && qa.peak && qa.duration !== false && t.metrics?.audio;
  });
  if (
    good.length === 1 &&
    e.recordings.every(
      (t) =>
        t === good[0] || Object.values(audioChecks(t.metrics)).includes(false),
    )
  )
    return good[0];
}
export function canApprove(e: Edition, r: Review, id: string) {
  return (
    !e.source &&
    e.fingerprint === r.fingerprint &&
    !needsTake(e, r) &&
    (!r.take || r.take === id) &&
    Boolean(e.recordings.find((t) => t.id === id)?.video) &&
    (!requiresNative(e) || Boolean(r.reviewer)) &&
    !r.notes.some((n) => !n.done) &&
    e.questions.every((q) => Boolean(r.answers[q.id]))
  );
}

export type Task =
  | "changed"
  | "fixes"
  | "choose"
  | "native"
  | "question"
  | "lyrics"
  | "audio"
  | "video"
  | "ready"
  | "archive"
  | "project"
  | "running"
  | "failed";
export function taskFor(e: Edition, r: Review): Task {
  if (r.fingerprint !== e.fingerprint) return "changed";
  if (r.notes.some((n) => !n.done)) return "fixes";
  if (e.source) {
    if (e.source.status === "failed") return "failed";
    if (
      ["lyrics_review", "takes_review", "video_review"].includes(
        e.source.status,
      )
    )
      return "project";
    if (["approved", "published", "audio_ready"].includes(e.source.status))
      return "ready";
    return "running";
  }
  if (needsTake(e, r)) return "choose";
  if (e.questions.some((q) => !r.answers[q.id])) return "question";
  if (!e.recordings.length)
    return r.linkedProject ? "project" : r.lyricsApproved ? "audio" : "lyrics";
  if (requiresNative(e) && !r.reviewer) return "native";
  if (r.approved) return "ready";
  if (e.recordings.find((t) => t.id === (r.take ?? e.recordings[0].id))?.upload)
    return "archive";
  return "video";
}

export const pending = (task: Task) =>
  !["running", "ready", "archive"].includes(task);

// Decisions in this notebook are editorial only. A change cannot enqueue a job,
// debit credits, approve spending, or create a publication.
export function changeWorkspace(
  state: Workspace,
  edition: Edition | undefined,
  change: Change,
  uuid: () => string,
  now: () => string,
): Workspace {
  const next = structuredClone(state);
  next.revision++;
  if (change.type === "idea") {
    next.ideas.push({ ...change.idea, id: uuid() });
    return workspaceSchema.parse(next);
  }
  if (!edition || edition.source) throw new Error("edition");
  const r = reviewOf(edition, next);
  if (r.fingerprint !== edition.fingerprint && change.type !== "rebase")
    throw new Error("stale");
  const find = (id: string | undefined) =>
    edition.recordings.find((t) => t.id === id);
  switch (change.type) {
    case "rebase":
      if (r.fingerprint === edition.fingerprint) throw new Error("unchanged");
      next.reviews[edition.id] = {
        fingerprint: edition.fingerprint,
        notes: r.notes,
        answers: {},
        samples: {},
        releases: r.releases,
      };
      return workspaceSchema.parse(next);
    case "lyrics":
      if (edition.recordings.length || r.linkedProject)
        throw new Error("recording");
      r.lyrics = change.text;
      r.lyricsApproved = change.approve;
      break;
    case "take":
      if (
        edition.recordings.length < 2 ||
        (change.id !== null && !find(change.id))
      )
        throw new Error("take");
      r.take = change.id ?? undefined;
      r.approved = undefined;
      r.reviewer = undefined;
      break;
    case "reviewer":
      if (!requiresNative(edition) || needsTake(edition, r))
        throw new Error("reviewer");
      r.reviewer = change.name;
      r.approved = undefined;
      break;
    case "approve":
      if (change.id !== null && !canApprove(edition, r, change.id))
        throw new Error("approval");
      r.approved = change.id ?? undefined;
      break;
    case "answer":
      if (
        !edition.questions
          .find((q) => q.id === change.question)
          ?.options.some((o) => o.id === change.value)
      )
        throw new Error("option");
      r.answers[change.question] = change.value;
      r.approved = undefined;
      break;
    case "sample":
      if (
        !edition.samples?.find((s) => s.line === change.line)?.urls[
          change.index
        ]
      )
        throw new Error("sample");
      r.samples[change.line] = change.index;
      r.approved = undefined;
      break;
    case "annotate": {
      if (change.target === "general" && change.anchor)
        throw new Error("anchor");
      const take = find(change.recording);
      const target =
        change.target === "scene"
          ? take?.scenes.find((s) => s.id === change.anchor)
          : take?.lines.find((l) => l.id === change.anchor);
      if (
        (change.recording && !take) ||
        (change.target !== "general" && !target) ||
        (change.time !== undefined &&
          (!take || change.time > (take.metrics?.duration ?? 0) + 0.1))
      )
        throw new Error("anchor");
      const quote = target
        ? "text" in target
          ? target.text
          : target.label
        : edition.title;
      r.notes.push({
        id: uuid(),
        target: change.target,
        recording: change.recording,
        anchor: change.anchor,
        time: change.time,
        text: change.text,
        quote: quote.slice(0, 300),
        at: now(),
        done: false,
      });
      r.approved = undefined;
      break;
    }
    case "resolve": {
      const n = r.notes.find((n) => n.id === change.id);
      if (!n) throw new Error("note");
      n.done = change.done;
      r.approved = undefined;
      break;
    }
    case "release": {
      const current = r.take ?? edition.recordings[0]?.id;
      if (
        needsTake(edition, r) ||
        current !== change.recording ||
        r.linkedProject
      )
        throw new Error("recording");
      if (
        change.slot &&
        (!Number.isFinite(Date.parse(`${change.slot}Z`)) ||
          new Date(`${change.slot}Z`).toISOString().slice(0, 16) !==
            change.slot)
      )
        throw new Error("slot");
      r.releases[current ?? "draft"] = releaseSheet.parse(change);
      break;
    }
    case "link":
      if (!r.lyricsApproved || r.linkedProject || edition.recordings.length)
        throw new Error("link");
      r.linkedProject = change.project;
      break;
  }
  next.reviews[edition.id] = r;
  return workspaceSchema.parse(next);
}
