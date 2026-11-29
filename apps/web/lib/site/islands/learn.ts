import { initClipPlayer } from "./clip-player";
import { createStatusAnnouncer, initCopyBoxes } from "./copy-box";
import { initShell } from "./shell";

export function initGuideNavigation() {
  const links = Array.from(
    document.querySelectorAll<HTMLAnchorElement>("[data-docs-heading-link]"),
  );
  const headings = Array.from(
    document.querySelectorAll<HTMLElement>("[data-docs-heading]"),
  );
  const toggle = document.querySelector<HTMLButtonElement>(
    "[data-docs-drawer-toggle]",
  );
  const drawer = document.querySelector<HTMLElement>("[data-docs-drawer]");
  const controller = new AbortController();
  const { signal } = controller;
  let offsets: number[] = [];
  let headingMargin = 0;
  let current = -1;
  let end = Infinity;
  let selectedAt: number | undefined;
  let pointerNavigation = false;
  document.addEventListener(
    "pointerdown",
    () => {
      pointerNavigation = true;
    },
    { signal },
  );
  function markCurrent(index: number) {
    if (index === current) return;
    current = index;
    for (const link of links) {
      if (link.dataset.docsHeadingLink === headings[index].id) {
        link.setAttribute("aria-current", "location");
      } else {
        link.removeAttribute("aria-current");
      }
    }
  }
  function update() {
    if (document.hidden || !headings.length) return;
    if (window.scrollY === selectedAt) return;
    selectedAt = undefined;
    const position = window.scrollY + headingMargin + 1;
    let index = 0;
    while (index + 1 < offsets.length && offsets[index + 1] <= position)
      index++;
    // A fragment can scroll before the island loads, or after hashchange
    // measured fallback fonts. Check the destination at its live position.
    const next = headings[index + 1];
    if (next && location.hash === `#${next.id}`) {
      offsets[index + 1] = next.getBoundingClientRect().top + window.scrollY;
      if (offsets[index + 1] <= position) index++;
    }
    if (window.scrollY > 0 && window.scrollY >= end - 1)
      index = headings.length - 1;
    markCurrent(index);
  }
  function measure() {
    if (signal.aborted || document.hidden) return;
    if (!headings.length) return;
    const margin =
      parseFloat(getComputedStyle(headings[0]).scrollMarginTop) || 0;
    const padding =
      parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) ||
      0;
    headingMargin = margin + padding;
    offsets = headings.map(
      (h) => h.getBoundingClientRect().top + window.scrollY,
    );
    end = document.documentElement.scrollHeight - window.innerHeight;
    update();
  }
  function openDrawer(open: boolean) {
    if (!drawer || !toggle) return;
    drawer.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute(
      "aria-label",
      (open ? toggle.dataset.labelClose : toggle.dataset.labelOpen) ?? "",
    );
    if (open) drawer.querySelector<HTMLElement>("button")?.focus();
    else toggle.focus();
  }
  for (const link of links) {
    link.addEventListener(
      "click",
      (event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const index = headings.findIndex(
          (heading) => heading.id === link.dataset.docsHeadingLink,
        );
        if (index < 0) return;
        event.preventDefault();
        if (location.hash !== link.hash) history.pushState(null, "", link.hash);
        if (drawer?.contains(link)) openDrawer(false);
        const heading = headings[index];
        // WebKit can carry the previous control's keyboard ring through a mouse click.
        if (pointerNavigation && !heading.hasAttribute("data-pointer-focus")) {
          heading.setAttribute("data-pointer-focus", "");
          heading.addEventListener(
            "blur",
            () => heading.removeAttribute("data-pointer-focus"),
            { once: true },
          );
        }
        heading.focus({ preventScroll: true });
        // Complete the jump once. WebKit can replay a native fragment scroll
        // when the deferred fonts arrive, overriding the reader's next scroll.
        heading.scrollIntoView({ block: "start", behavior: "instant" });
        // pushState skips hashchange, so refresh the scroll spy here too.
        measure();
        selectedAt = window.scrollY;
        markCurrent(index);
      },
      { signal },
    );
  }
  toggle?.addEventListener("click", () => openDrawer(Boolean(drawer?.hidden)), {
    signal,
  });
  drawer?.addEventListener(
    "click",
    (e) => {
      if (e.defaultPrevented) return;
      const el = e.target instanceof Element ? e.target : null;
      const anchor = el?.closest<HTMLAnchorElement>("a");
      if (anchor || el?.closest("[data-docs-drawer-close]")) {
        openDrawer(false);
        if (anchor?.hash)
          document
            .getElementById(anchor.hash.slice(1))
            ?.focus({ preventScroll: true });
      }
    },
    { signal },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      pointerNavigation = false;
      if (!drawer || drawer.hidden) return;
      if (e.key === "Escape") openDrawer(false);
      if (e.key !== "Tab") return;
      const controls = drawer.querySelectorAll<HTMLElement>("button, a[href]");
      const first = controls[0];
      const last = controls[controls.length - 1];
      const boundary = e.shiftKey ? first : last;
      if (document.activeElement === boundary) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    },
    { signal },
  );
  const resize =
    typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
  resize?.observe(document.body);
  const phone = window.matchMedia?.("(max-width: 47.9375em)");
  phone?.addEventListener(
    "change",
    () => {
      if (!phone.matches && drawer && !drawer.hidden) {
        openDrawer(false);
        document
          .querySelector<HTMLElement>(
            ".site-docs-sidebar__nav [aria-current=page], .site-docs-sidebar__section",
          )
          ?.focus();
      }
    },
    { signal },
  );
  window.addEventListener("hashchange", measure, { signal });
  window.addEventListener("resize", measure, { signal });
  window.addEventListener("scroll", update, { signal, passive: true });
  document.addEventListener("visibilitychange", measure, { signal });
  document.fonts?.addEventListener("loadingdone", measure, { signal });
  measure();
  return () => {
    controller.abort();
    resize?.disconnect();
  };
}

if (
  typeof window !== "undefined" &&
  !("__SITE_ISLAND_MANUAL_INIT__" in window)
) {
  initShell();
  initGuideNavigation();
  initClipPlayer();
  const data = document.getElementById("learn-copy");
  if (data?.textContent)
    initCopyBoxes({
      copy: JSON.parse(data.textContent),
      announce: createStatusAnnouncer("[data-learn-status]").announce,
    });
}
