// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { initGuideNavigation } from "./learn";

it("tracks headings from cached geometry, remeasures on resize and disconnects on teardown", () => {
  document.body.innerHTML =
    '<a data-docs-heading-link="verse"></a><a data-docs-heading-link="chorus"></a><h2 id="verse" data-docs-heading>Verse</h2><h2 id="chorus" style="scroll-margin-top:92px" data-docs-heading>Chorus</h2>';
  const headings = document.querySelectorAll("h2");
  headings[0].style.scrollMarginTop = "92px";
  document.documentElement.style.scrollPaddingTop = "68px";
  const first = vi
    .spyOn(headings[0], "getBoundingClientRect")
    .mockReturnValue({ top: 100 } as DOMRect);
  const second = vi
    .spyOn(headings[1], "getBoundingClientRect")
    .mockReturnValue({ top: 600 } as DOMRect);
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(
    3000,
  );
  const stop = initGuideNavigation();
  try {
    expect(
      document
        .querySelector("[aria-current]")
        ?.getAttribute("data-docs-heading-link"),
    ).toBe("verse");
    vi.stubGlobal("scrollY", 440);
    window.dispatchEvent(new Event("scroll"));
    expect(
      document
        .querySelector("[aria-current]")
        ?.getAttribute("data-docs-heading-link"),
    ).toBe("chorus");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("resize"));
    expect(second).toHaveBeenCalledTimes(2);
    // An anchor jump can land after an internal reflow without resizing the page.
    second.mockReturnValue({ top: 160 } as DOMRect);
    window.dispatchEvent(new Event("hashchange"));
    expect(
      document
        .querySelector("[aria-current]")
        ?.getAttribute("data-docs-heading-link"),
    ).toBe("chorus");
    expect(second).toHaveBeenCalledTimes(3);
    stop();
    window.dispatchEvent(new Event("resize"));
    expect(second).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty("scroll-padding-top");
    document.body.replaceChildren();
  }
});

it("remeasures other sections after a sidebar pushState jump", () => {
  document.body.innerHTML =
    '<a href="#one" data-docs-heading-link="one"></a><a href="#two" data-docs-heading-link="two"></a><h2 id="one" data-docs-heading></h2><h2 id="two" data-docs-heading></h2>';
  const [one, two] = document.querySelectorAll("h2");
  const [firstLink, secondLink] = document.querySelectorAll("a");
  one.scrollIntoView = vi.fn();
  const bounds = vi.spyOn(two, "getBoundingClientRect");
  bounds.mockReturnValue({ top: 600 } as DOMRect);
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(
    3000,
  );
  const stop = initGuideNavigation();
  try {
    bounds.mockReturnValue({ top: 400 } as DOMRect);
    firstLink.click();
    expect(location.hash).toBe("#one");
    vi.stubGlobal("scrollY", 410);
    window.dispatchEvent(new Event("scroll"));
    expect(secondLink.getAttribute("aria-current")).toBe("location");
  } finally {
    stop();
    history.replaceState(null, "", location.pathname);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  }
});

it("recognizes a fragment that lands after the heading geometry was cached", () => {
  document.body.innerHTML =
    '<a data-docs-heading-link="two"></a><h2 id="one" style="scroll-margin-top:92px" data-docs-heading></h2><h2 id="two" style="scroll-margin-top:92px" data-docs-heading></h2>';
  const second = document.getElementById("two") as HTMLElement;
  history.replaceState(null, "", "#two");
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(
    3000,
  );
  const bounds = vi.spyOn(second, "getBoundingClientRect");
  bounds.mockReturnValue({ top: 1398 } as DOMRect);
  const stop = initGuideNavigation();
  try {
    window.dispatchEvent(new Event("hashchange"));
    // WebKit delivers the scroll after font metrics have changed the offset.
    vi.stubGlobal("scrollY", 1302);
    bounds.mockReturnValue({ top: 92.34375 } as DOMRect);
    window.dispatchEvent(new Event("scroll"));
    expect(document.querySelector("a")?.getAttribute("aria-current")).toBe(
      "location",
    );
  } finally {
    stop();
    history.replaceState(null, "", location.pathname);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  }
});
