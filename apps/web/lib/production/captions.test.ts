import { expect, it } from "vitest";
import { captions } from "./captions";

it("clips caption ranges to a preview, with proper escaping", () => {
  const value = captions(
    [
      { start: 0, end: 1, text: "earlier" },
      { start: 2.9, end: 4.012, text: "2 < 3 & 4 > 1" },
      { start: 8, end: 16, text: "one\nmore" },
      { start: 15, end: 18, text: "later" },
    ],
    3,
    12,
  );
  expect(decodeURIComponent(value ?? "")).toBe(
    "data:text/vtt;charset=utf-8,WEBVTT\n\n00:00:00.000 --> 00:00:01.012\n2 &lt; 3 &amp; 4 &gt; 1\n\n00:00:05.000 --> 00:00:12.000\none more\n",
  );
});
it("omits a blank subtitle track and ignores missing or invalid timestamps", () => {
  expect(
    captions([
      { text: "untimed" },
      { text: "out", start: 5, end: 4 },
      { text: "", start: 1, end: 3 },
    ]),
  ).toBeUndefined();
  expect(
    decodeURIComponent(
      captions([{ text: "intro", start: 3599.8, end: 3600.01 }]) ?? "",
    ),
  ).toContain("00:59:59.800 --> 01:00:00.010");
});
