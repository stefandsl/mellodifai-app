export function initExample(): void {
  const panel = document.querySelector<HTMLElement>("[data-example-panel]");
  if (!panel) return;
  const audio = panel.querySelector("audio");
  const original = panel.querySelector<HTMLButtonElement>(
    "[data-play-original]",
  );
  const word = panel.querySelector<HTMLButtonElement>("[data-word]");
  const replace = panel.querySelector<HTMLButtonElement>("[data-replace]");
  const restore = panel.querySelector<HTMLButtonElement>("[data-restore]");
  const status = panel.querySelector<HTMLElement>('[role="status"]');
  if (!original || !audio || !word || !replace || !restore || !status) return;

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) audio.pause();
  });
  const timedWords = panel.querySelectorAll<HTMLElement>("[data-start]");
  audio.addEventListener("timeupdate", () => {
    for (const token of timedWords) {
      token.toggleAttribute(
        "data-playing",
        audio.currentTime >= Number(token.dataset.start) &&
          audio.currentTime < Number(token.dataset.end),
      );
    }
  });
  word.addEventListener("click", () => {
    word.setAttribute("aria-pressed", "true");
    replace.disabled = false;
  });
  const playTake = (src: string) => {
    audio.src = src;
    audio.hidden = false;
    original.hidden = true;
    void audio.play().catch((error: unknown) => {
      if (
        audio.getAttribute("src") === src &&
        !(error instanceof DOMException && error.name === "AbortError")
      )
        status.textContent = status.dataset.failed ?? "";
    });
  };
  original.addEventListener("click", () => {
    playTake(String(panel.dataset.original));
    audio.focus();
  });
  const switchTake = (changed: boolean) => {
    audio.pause();
    word.textContent = String(
      changed ? replace.dataset.after : word.dataset.before,
    );
    word.setAttribute("aria-pressed", "false");
    word.disabled = changed;
    replace.disabled = true;
    restore.disabled = !changed;
    status.textContent = String(
      changed ? status.dataset.applied : status.dataset.restored,
    );
    (changed ? restore : word).focus();
    if (changed) {
      playTake(String(panel.dataset.take));
    } else {
      audio.removeAttribute("src");
      audio.load();
      audio.hidden = true;
      original.hidden = false;
    }
  };
  replace.addEventListener("click", () => switchTake(true));
  restore.addEventListener("click", () => switchTake(false));
}
