import { expect, it } from "vitest";
import { lyricWordRange } from "./video-edits.js";

const lines = [["Lead", "in"], [], ["One"], ["Last", "line"]];
it("maps inclusive lines to inclusive word indices", () => {
  expect(lyricWordRange(lines, 1, 1)).toEqual({ fromIndex: 0, toIndex: 1 });
  expect(lyricWordRange(lines, 3, 4)).toEqual({ fromIndex: 2, toIndex: 4 });
});
it.each([
  [0, 1],
  [1, 5],
  [4, 3],
  [2, 4],
  [1, 2],
  [1.5, 4],
  [1, 3.5],
])("rejects invalid endpoints %d..%d", (first, last) => {
  expect(lyricWordRange(lines, first, last)).toBeNull();
});
