import { afterEach, expect, it, vi } from "vitest";
import { initDemo } from "./auth";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("suspends typing while hidden and finishes immediately when reduced motion is requested", () => {
  vi.useFakeTimers();
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const root = document.createElement("aside");
  root.innerHTML =
    '<button data-demo-prompt="Acoustic guitar"></button><p data-typing></p><p data-description></p>';
  initDemo(root);
  const typed = root.querySelector("[data-typing]");
  vi.advanceTimersByTime(84);
  expect(typed?.textContent).toBe("Ac");
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(4200);
  expect(typed?.textContent).toBe("Ac");
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(42);
  expect(typed?.textContent).toBe("Aco");
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  expect(typed?.textContent).toBe("Acoustic guitar");
  expect(vi.getTimerCount()).toBe(0);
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
