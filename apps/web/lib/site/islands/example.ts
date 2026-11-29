export function initExample(): void {
  const panel = document.querySelector<HTMLElement>("[data-example-panel]");
  if (!panel) return;
  const audio = panel.querySelector("audio");
  const word = panel.querySelector<HTMLButtonElement>("[data-word]");
  const replace = panel.querySelector<HTMLButtonElement>("[data-replace]");
  const restore = panel.querySelector<HTMLButtonElement>("[data-restore]");
  const status = panel.querySelector<HTMLElement>('[role="status"]');
  if (!audio || !word || !replace || !restore || !status) return;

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
  const switchTake = (changed: boolean) => {
    audio.pause();
    audio.src = String(changed ? panel.dataset.take : panel.dataset.original);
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
    if (changed)
      void audio.play().catch((error: unknown) => {
        if (
          !restore.disabled &&
          !(error instanceof DOMException && error.name === "AbortError")
        )
          status.textContent = status.dataset.failed ?? "";
      });
  };
  replace.addEventListener("click", () => switchTake(true));
  restore.addEventListener("click", () => switchTake(false));
}
