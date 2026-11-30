// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { initExample } from "./example";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("tracks the active word and pauses the take when the page is hidden", () => {
  document.body.innerHTML = `<section data-example-panel>
    <button data-play-original></button><audio></audio><span data-start="1" data-end="2"></span>
    <button data-word></button><button data-replace></button>
    <button data-restore></button><p role="status"></p></section>`;
  const audio = document.querySelector("audio");
  const token = document.querySelector("[data-start]");
  if (!audio || !token) throw new Error("Missing test markup");
  const pause = vi.spyOn(audio, "pause").mockImplementation(() => {});
  initExample();
  for (const [time, active] of [
    [0, false],
    [1, true],
    [2, false],
  ] as const) {
    audio.currentTime = time;
    audio.dispatchEvent(new Event("timeupdate"));
    expect(token.hasAttribute("data-playing")).toBe(active);
  }
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(pause).not.toHaveBeenCalled();
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(pause).toHaveBeenCalledOnce();
});
