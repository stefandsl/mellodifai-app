// Vanilla interactive island for /recipes/<slug>: reuses the shared clip player helper
// and wires the horizontal more-recipes scroll arrows. Zero React or Astryx runtime code.
import { initClipPlayer } from "./clip-player";
import { initExample } from "./example";
import { initShell } from "./shell";

export { initClipPlayer };

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function initCardRow(): void {
  const rows = document.querySelectorAll<HTMLElement>("[data-card-row]");
  for (const row of rows) {
    const track = row.querySelector<HTMLElement>("[data-card-row-track]");
    const prev = row.querySelector<HTMLButtonElement>("[data-card-row-prev]");
    const next = row.querySelector<HTMLButtonElement>("[data-card-row-next]");
    if (!track || !prev || !next) continue;

    const updateButtons = () => {
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      prev.disabled = track.scrollLeft <= 1;
      next.disabled = maxScroll > 0 && track.scrollLeft >= maxScroll - 1;
    };

    const scrollStep = (dir: -1 | 1) => {
      const firstCard = track.firstElementChild as HTMLElement | null;
      const step = (firstCard?.getBoundingClientRect().width || 391) + 12;
      const behavior: ScrollBehavior = prefersReducedMotion()
        ? "auto"
        : "smooth";
      if (typeof track.scrollBy === "function") {
        track.scrollBy({ left: dir * step, behavior });
      } else {
        track.scrollLeft = Math.max(0, track.scrollLeft + dir * step);
      }
      updateButtons();
    };

    prev.addEventListener("click", () => scrollStep(-1));
    next.addEventListener("click", () => scrollStep(1));
    track.addEventListener("scroll", updateButtons, { passive: true });
    window.addEventListener("resize", updateButtons, { passive: true });
    updateButtons();
  }
}

export function initRecipeDetail(): void {
  initShell();
  initExample();
  initClipPlayer();
  initCardRow();
}

if (
  typeof window !== "undefined" &&
  !("__SITE_ISLAND_MANUAL_INIT__" in window)
) {
  initRecipeDetail();
}
