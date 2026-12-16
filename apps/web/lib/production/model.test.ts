import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  audioChecks,
  audioPick,
  type Change,
  changeWorkspace,
  type Edition,
  emptyWorkspace,
  pending,
  requestSchema,
  reviewOf,
  taskFor,
  type Workspace,
  withIdeas,
} from "./model";

function example(): Edition {
  const recording = {
    id: "a",
    title: "A",
    video: "/a.mp4",
    waveform: [12, 10],
    metrics: {
      width: 1920,
      height: 1080,
      duration: 12,
      lufs: -15,
      peak: -0.8,
      timingDelta: 0.1,
      decoded: true,
      audio: true,
    },
    lines: [
      { id: "l1", section: "Hook", text: "A new verse", start: 0.5, end: 1 },
    ],
    scenes: [{ id: "c1", time: 5, label: "Close-up" }],
  };
  return {
    id: "track",
    title: "Song",
    locale: "en-GB",
    template: "Lyrics",
    lyrics: "",
    fingerprint: "master-1",
    questions: [],
    recordings: [
      recording,
      {
        ...recording,
        id: "b",
        title: "B",
        video: "/b.mp4",
        metrics: { ...recording.metrics, peak: -1.1 },
      },
    ],
  };
}

const apply = (
  e: Edition | undefined,
  change: Change,
  state: Workspace = emptyWorkspace(),
) => changeWorkspace(state, e, change, randomUUID, () => "2026-01-02");
const task = (edition: Edition, state: Workspace) =>
  taskFor(edition, reviewOf(edition, state));

describe("Production reviews", () => {
  it("offers a technical preference only for a clear, measured difference", () => {
    const e = example();
    expect(audioPick(e)?.id).toBe("b");
    expect(task(e, emptyWorkspace())).toBe("choose");
    const m = e.recordings[0].metrics;
    if (!m) throw Error();
    expect(
      audioChecks({ ...m, peak: -1, lufs: -13, timingDelta: 0.5 }),
    ).toEqual({ loudness: true, peak: true, duration: true });
    expect(
      audioChecks({ ...m, peak: -0.9, lufs: -15.1, timingDelta: 0.51 }),
    ).toEqual({ loudness: false, peak: false, duration: false });
    m.peak = null;
    expect(audioPick(e)).toBeUndefined();
    m.peak = -1;
    expect(audioPick(e)).toBeUndefined();
  });
  it("separates audition, take selection, video signoff and release planning", () => {
    const e = example();
    expect(() => apply(e, { type: "approve", id: "a" })).toThrow();
    expect(() => apply(e, { type: "take", id: "unknown" })).toThrow();
    const selected = apply(e, { type: "take", id: "b" });
    expect(task(e, selected)).toBe("video");
    expect(() => apply(e, { type: "approve", id: "a" }, selected)).toThrow();
    const approved = apply(e, { type: "approve", id: "b" }, selected);
    const form = {
      type: "release" as const,
      recording: "b",
      title: "Draft",
      playlist: "Optional",
      slot: "2027-01-01T22:00",
      provenance: "Original lyrics",
    };
    const plan = apply(e, form, approved);
    expect(plan.reviews.track).toMatchObject({
      take: "b",
      approved: "b",
      releases: { b: { title: "Draft", slot: form.slot } },
    });
    expect(plan.revision).toBe(3);
    expect(plan).not.toHaveProperty("jobs");
    expect(pending(task(e, plan))).toBe(false);
    expect(() =>
      apply(e, { ...form, slot: "2027-02-29T18:00" }, approved),
    ).toThrow();
    const reopened = apply(e, { type: "take", id: null }, plan);
    expect(task(e, reopened)).toBe("choose");
    expect(() => apply(e, form, reopened)).toThrow("recording");
    const switched = apply(e, { type: "take", id: "a" }, reopened);
    expect(() => apply(e, form, switched)).toThrow("recording");
    const revised = apply(
      e,
      { ...form, recording: "a", title: "A version" },
      switched,
    );
    expect(revised.reviews.track.releases).toMatchObject({
      a: { title: "A version" },
      b: { title: "Draft" },
    });
    expect(approved.reviews.track.approved).toBe("b");
    expect(reopened.reviews.track.approved).toBeUndefined();
  });
  it("requires a native reviewer and clears the review on a new take", () => {
    const e = { ...example(), locale: "ja-JP" };
    const selected = apply(e, { type: "take", id: "a" });
    expect(task(e, selected)).toBe("native");
    expect(() => apply(e, { type: "approve", id: "a" }, selected)).toThrow();
    const reviewed = apply(e, { type: "reviewer", name: "Reviewer" }, selected);
    const signed = apply(e, { type: "approve", id: "a" }, reviewed);
    expect(task(e, signed)).toBe("ready");
    expect(task(e, apply(e, { type: "take", id: "b" }, signed))).toBe("native");
  });
  it("validates the recording and preserves separate voice, screen and scene anchors", () => {
    const e = example();
    const anchor = {
      type: "annotate" as const,
      target: "voice" as const,
      text: "Again",
      anchor: "l1",
      recording: "a",
      time: 0.5,
    };
    const selected = apply(e, { type: "take", id: "a" });
    expect(() => apply(e, { ...anchor, recording: "wrong" })).toThrow();
    expect(() => apply(e, { ...anchor, anchor: "c1" })).toThrow();
    expect(() => apply(e, { ...anchor, time: 550 })).toThrow();
    const a = apply(e, anchor, selected);
    const b = apply(e, { ...anchor, target: "screen" }, a);
    const c = apply(e, { ...anchor, anchor: "c1", target: "scene" }, b);
    expect(c.reviews.track.notes.map((n) => n.quote)).toEqual([
      "A new verse",
      "A new verse",
      "Close-up",
    ]);
    expect(task(e, c)).toBe("fixes");
    expect(() => apply(e, { type: "approve", id: "a" }, c)).toThrow();
    const fixed = c.reviews.track.notes.reduce(
      (s, n) => apply(e, { type: "resolve", id: n.id, done: true }, s),
      c,
    );
    expect(task(e, fixed)).toBe("video");
    const changed = { ...e, fingerprint: "master-2" };
    expect(task(changed, fixed)).toBe("changed");
    expect(() => apply(changed, { type: "approve", id: "a" }, fixed)).toThrow();
    const rebased = apply(changed, { type: "rebase" }, fixed);
    expect(task(changed, rebased)).toBe("choose");
    expect(rebased.reviews.track.notes).toHaveLength(3);
  });
  it("never treats a sample preference or a paid option as an approval", () => {
    const e = example();
    e.samples = [{ line: "l1", urls: ["one.mp3", "two.mp3"] }];
    e.questions = [
      {
        id: "shot",
        scene: "c1",
        prompt: "Which?",
        options: [
          {
            id: "paid",
            label: "Generate",
            note: "",
            credits: 100,
            recommended: false,
          },
        ],
      },
    ];
    const start = apply(e, { type: "take", id: "a" });
    expect(task(e, start)).toBe("question");
    expect(() => apply(e, { type: "approve", id: "a" }, start)).toThrow();
    expect(() =>
      apply(e, { type: "sample", line: "l1", index: 2 }, start),
    ).toThrow();
    const compared = apply(e, { type: "sample", line: "l1", index: 0 }, start);
    const answered = apply(
      e,
      { type: "answer", question: "shot", value: "paid" },
      compared,
    );
    expect(task(e, answered)).toBe("video");
    expect(answered.reviews.track.samples.l1).toBe(0);
    expect(answered.reviews.track.approved).toBeUndefined();
    expect(answered).not.toHaveProperty("jobs");
  });
  it("creates another locale in a family and requires approved lyrics before linking", () => {
    const idea = {
      type: "idea" as const,
      idea: {
        title: "Working title",
        concept: "An idea",
        locale: "it-IT",
        lyrics: "",
      },
    };
    const one = apply(undefined, idea);
    const two = apply(
      undefined,
      {
        ...idea,
        idea: { ...idea.idea, family: one.ideas[0].id, locale: "en-AU" },
      },
      one,
    );
    const families = withIdeas([], two);
    expect(families).toHaveLength(1);
    const e = families[0].editions[1];
    expect(e.locale).toBe("en-AU");
    const link = { type: "link" as const, project: randomUUID() };
    expect(() => apply(e, link, two)).toThrow();
    const saved = apply(
      e,
      { type: "lyrics", text: "A line", approve: true },
      two,
    );
    expect(task(e, saved)).toBe("audio");
    const linked = apply(e, link, saved);
    expect(task(e, linked)).toBe("project");
    expect(() =>
      apply(e, { type: "lyrics", text: "Again", approve: false }, linked),
    ).toThrow();
    expect(
      requestSchema.safeParse({
        revision: 2,
        change: { ...idea, idea: { ...idea.idea, locale: "../" } },
      }).success,
    ).toBe(false);
  });
  it("leaves app jobs and approval authority in the original project", () => {
    const e = example();
    e.source = {
      projectId: "abc",
      href: "/projects/abc",
      status: "takes_review",
      queue: null,
      chosen: null,
    };
    expect(task(e, emptyWorkspace())).toBe("project");
    expect(() => apply(e, { type: "take", id: "b" })).toThrow();
  });
});
