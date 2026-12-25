// @vitest-environment node
import { describe, expect, it } from "vitest";
import { sceneSheet } from "../../lib/production/scene-sheet";
import { checkTimes } from "./compare";
import { manifestSchema } from "./manifest";
import { audioSummary, peaks } from "./media";
import { parseWeekly, readCaptions, timedLines } from "./parse";
import { draftStory, readSceneSheet, resolveStory } from "./story";

function line(text: string, start: number) {
  return {
    text,
    section: "Verse",
    words: [{ w: text, start, end: start + 0.9 }],
  };
}

describe("offline studio import", () => {
  it("decodes markers, stable line IDs, repeated lyrics and subtitle tags", () => {
    const text =
      "\uFEFF1\r\n00:00:01,100 --> 00:00:02,800\r\n<i>One</i>\r\nmore\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nOne more";
    const captions = readCaptions(text, 5);
    expect(captions[0]).toMatchObject({
      text: "One more",
      start: 1.1,
      end: 2.8,
    });
    expect(captions[0].id).not.toBe(captions[1].id);
    const old = timedLines([line("Verse", 2)], 5);
    const revised = timedLines([line("Inserted", 0), line("Verse", 2)], 5);
    expect(revised[1].id).toBe(old[0].id);
    expect(() => readCaptions("bad", 10)).toThrow();
    expect(() => timedLines([line("one", 3), line("two", 2)], 6)).toThrow();
    expect(() => timedLines([line("late", 4)], 4)).toThrow();
    expect(() => timedLines([{ ...line("blank", 2), words: [] }], 5)).toThrow();
  });
  it("anchors story cards to stable word IDs, validates coordinates, and drafts a new edition", () => {
    const raw = [
      line("Line", 2),
      {
        ...line("Twice twice", 5),
        words: [
          { w: "Twice", start: 5, end: 5.9 },
          { w: "twice", start: 6, end: 6.7 },
        ],
      },
    ];
    const lines = timedLines(raw, 10);
    const scene = { line: 1, from: 1, start: 6, end: 7, label: "", words: [] };
    const cards = resolveStory([scene], raw, lines, 10);
    expect(cards[0]).toMatchObject({ lineId: lines[1].id, word: "twice" });
    const changed = [line("Intro", 0), ...raw];
    const updated = resolveStory(
      [{ ...scene, line: 2 }],
      changed,
      timedLines(changed, 10),
      10,
    );
    expect(updated[0].wordId).toBe(cards[0].wordId);
    expect(updated[0].id).toBe(cards[0].id);
    const firstDraft = draftStory(raw, lines, 10);
    expect(firstDraft).toHaveLength(2);
    expect(firstDraft[1].wordId).not.toBe(cards[0].wordId);
    expect(() => resolveStory([{ ...scene, from: 2 }], raw, lines, 10)).toThrow(
      "word anchor",
    );
    expect(() =>
      resolveStory([{ ...scene, start: 7 }], raw, lines, 10),
    ).toThrow("time");
    expect(() =>
      resolveStory([scene], [line("Changed", 0)], lines, 10),
    ).toThrow("Unmatched lyric");
  });
  it("round-trips an editable scene sheet without exposing files or trusting unknown anchors", () => {
    const raw = [line("Start", 1), line("End", 4)];
    const lines = timedLines(raw, 10);
    const draft = draftStory(raw, lines, 10);
    const sheet = sceneSheet(
      draft.map((s) => ({
        ...s,
        image: "/private/still",
        direction: "Soft light",
      })),
    );
    expect(JSON.stringify(sheet)).not.toContain("private");
    const parsed = readSceneSheet(sheet, raw, lines, 10);
    expect(parsed[1]).toMatchObject({
      lineId: lines[1].id,
      word: "End",
      direction: "Soft light",
    });
    for (const override of [
      { lineId: lines[1].id },
      { wordId: "bad" },
      { start: -1 },
      { start: 5 },
      { end: 10.1 },
      { wordId: undefined },
      { id: draft[1].id },
      { image: "private" },
    ])
      expect(() =>
        readSceneSheet(
          {
            ...sheet,
            cards: [{ ...sheet.cards[0], ...override }, sheet.cards[1]],
          },
          raw,
          lines,
          10,
        ),
      ).toThrow();
  });
  it("flags word-time reversals while preserving the original timing", () => {
    const raw = [
      {
        text: "some overlap",
        words: [
          { w: "some", start: 0.6, end: 0.8 },
          { w: "overlap", start: 0.5, end: 1.2 },
        ],
      },
    ];
    expect(timedLines(raw, 5)[0]).toMatchObject({
      wordOrderWarning: true,
      start: 0.6,
      end: 1.2,
    });
  });
  it("keeps the reporting formats separate and unknown data distinct from zero", () => {
    const r = parseWeekly({
      date: "2026-01-01",
      rows: [
        {
          id: "first",
          title: "A",
          kind: "short",
          pct: null,
          week: 42,
          subs: 0,
        },
        {
          id: "second",
          title: "B",
          kind: "long",
          pct: 65.32,
          week: 0,
          subs: 1,
        },
        { id: "unrecognized", title: "C", kind: "other", week: 12 },
      ],
    });
    expect(r.results).toHaveLength(2);
    expect(r.results[0]).toMatchObject({
      retention: null,
      week: 42,
      format: "short",
      subscribers: 0,
    });
    expect(r.results[1]).toMatchObject({
      retention: 65.32,
      week: 0,
      format: "long",
    });
    expect(JSON.stringify(r.results)).not.toContain("first");
  });
  it("reads only measured levels and the actual waveform", () => {
    expect(
      audioSummary(
        "Integrated loudness:\n I: -13.6 LUFS\nTrue peak:\n Peak: -2.0 dBFS",
      ),
    ).toEqual({ lufs: -13.6, peak: -2 });
    expect(audioSummary("No audio")).toEqual({ lufs: null, peak: null });
    const pcm = Buffer.alloc(8);
    pcm.writeInt16LE(1800, 6);
    expect(peaks(pcm, 2)).toEqual([0, 100]);
    expect(checkTimes(180)).toHaveLength(10);
  });
  it("refuses duplicate IDs, unsafe identifiers, ambiguous time sources and unknown fields", () => {
    const edition = { id: "song", title: "Test", locale: "en-US" };
    const group = {
      id: "office",
      title: "Draft",
      concept: "Test",
      editions: [edition],
    };
    const config = { schema: 1, families: [group] };
    expect(manifestSchema.safeParse(config).success).toBe(true);
    for (const e of [
      { ...edition, id: "constructor" },
      { ...edition, id: "../local" },
      { ...edition, timeZone: "Nowhere" },
      {
        ...edition,
        recordings: [
          {
            id: "a",
            title: "A",
            audio: "a.wav",
            timing: "one",
            captions: "two",
          },
        ],
      },
    ]) {
      expect(
        manifestSchema.safeParse({
          ...config,
          families: [{ ...group, editions: [e] }],
        }).success,
      ).toBe(false);
    }
    expect(
      manifestSchema.safeParse({
        ...config,
        families: [group, { ...group, id: "second" }],
      }).success,
    ).toBe(false);
    expect(
      manifestSchema.safeParse({ ...config, extra: "unexpected" }).success,
    ).toBe(false);
  });
});
