import { afterEach, expect, it, vi } from "vitest";
import { initDemo, wordEnds } from "./auth";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("suspends typing while hidden, never cuts a word mid-way, and finishes immediately on reduced motion", () => {
  vi.useFakeTimers();
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const root = document.createElement("aside");
  root.innerHTML =
    '<button data-demo-prompt="Acoustic guitar"></button><p data-typing></p><p data-description></p>';
  initDemo(root);
  const typed = root.querySelector("[data-typing]");
  vi.advanceTimersByTime(8 * 42);
  expect(typed?.textContent).toBe("Acoustic");
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(4200);
  expect(typed?.textContent).toBe("Acoustic");
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(42);
  expect(typed?.textContent).toBe("Acoustic");
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  expect(typed?.textContent).toBe("Acoustic guitar");
  expect(vi.getTimerCount()).toBe(0);
});

it("never shows a cut Italian word like 'Aggiungi una se' at any point during the demo", () => {
  vi.useFakeTimers();
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const prompt = "Aggiungi una seconda voce al ritornello finale.";
  const allowed = new Set([
    "",
    ...wordEnds(prompt).map((end) => prompt.slice(0, end)),
  ]);
  const root = document.createElement("aside");
  root.innerHTML = `<button data-demo-prompt="${prompt}"></button><p data-typing></p><p data-description></p>`;
  initDemo(root);
  const typed = root.querySelector("[data-typing]");
  for (let ms = 0; ms <= prompt.length * 42; ms += 42) {
    const text = typed?.textContent ?? "";
    expect(allowed.has(text)).toBe(true);
    expect(text).not.toBe("Aggiungi una se");
    vi.advanceTimersByTime(42);
  }
  expect(typed?.textContent).toBe(prompt);
});

it("keeps an already ordered demo attached across initialization and breakpoint updates", () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal("matchMedia", () => media);
  const parent = document.createElement("main");
  const root = document.createElement("aside");
  const pane = document.createElement("section");
  pane.className = "auth-pane";
  parent.append(root, pane);
  const observer = new MutationObserver(() => {});
  observer.observe(parent, { childList: true });
  initDemo(root);
  expect(observer.takeRecords()).toHaveLength(0);
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  expect(pane.nextElementSibling).toBe(root);
  observer.takeRecords();
  media.dispatchEvent(new Event("change"));
  expect(observer.takeRecords()).toHaveLength(0);
  observer.disconnect();
});
