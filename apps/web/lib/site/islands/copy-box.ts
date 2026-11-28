// Shared vanilla clipboard helper for CopyBox buttons (C08 pattern reused by C12 Guides).
// Writes via navigator.clipboard.writeText with a textarea execCommand("copy") fallback
// so copying works across Chromium, Firefox, and WebKit, and announces into an SSR status region.

export const COPY_RESET_MS = 1800;

export type CopyBoxCopy = {
  copyButton: string;
  copiedButton: string;
  copyStatus: string;
  copyFailed: string;
};

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback.
    }
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    area.setAttribute("aria-hidden", "true");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    area.style.pointerEvents = "none";
    document.body.appendChild(area);
    area.select();
    const ok =
      typeof document.execCommand === "function" &&
      document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function setCopyButtonText(button: HTMLButtonElement, text: string): void {
  const label = button.querySelector<HTMLElement>('[data-btn-label="true"]');
  if (label) {
    label.textContent = text;
  } else {
    button.textContent = text;
  }
}

export function createStatusAnnouncer(selector: string) {
  let pendingRaf: number | null = null;
  const announce = (message: string) => {
    const region = document.querySelector<HTMLElement>(selector);
    if (!region) return;
    if (pendingRaf !== null) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
    // Clear then write on the next frame so repeated identical actions re-announce
    // while keeping the SSR role="status" / aria-live="polite" attributes intact.
    region.textContent = "";
    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = null;
      region.textContent = message;
    });
  };
  const destroy = () => {
    if (pendingRaf !== null) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
  };
  return { announce, destroy };
}

export function initCopyBoxes(options: {
  copy: CopyBoxCopy;
  announce: (message: string) => void;
  root?: ParentNode;
}): { resetAll: () => void; destroy: () => void } {
  const root = options.root ?? document;
  const timers = new WeakMap<
    HTMLButtonElement,
    ReturnType<typeof setTimeout>
  >();
  const buttons = Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-copy-button="true"]'),
  );

  const resetButton = (btn: HTMLButtonElement) => {
    const prev = timers.get(btn);
    if (prev) {
      clearTimeout(prev);
      timers.delete(btn);
    }
    btn.removeAttribute("data-copied");
    setCopyButtonText(btn, options.copy.copyButton);
  };

  const resetAll = () => {
    for (const btn of buttons) {
      resetButton(btn);
    }
  };

  const onCopyClick = (event: MouseEvent) => {
    const target = event.currentTarget as HTMLButtonElement | null;
    if (!target) return;
    const text = target.getAttribute("data-copy-text") ?? "";
    const label =
      target.getAttribute("data-copy-label") ?? options.copy.copyButton;
    void copyTextToClipboard(text).then((ok) => {
      if (ok) {
        const prev = timers.get(target);
        if (prev) clearTimeout(prev);
        target.setAttribute("data-copied", "true");
        setCopyButtonText(target, options.copy.copiedButton);
        options.announce(options.copy.copyStatus.replace("{label}", label));
        const timer = setTimeout(() => {
          timers.delete(target);
          target.removeAttribute("data-copied");
          setCopyButtonText(target, options.copy.copyButton);
        }, COPY_RESET_MS);
        timers.set(target, timer);
      } else {
        options.announce(options.copy.copyFailed);
      }
    });
  };

  for (const btn of buttons) {
    btn.addEventListener("click", onCopyClick);
  }

  return {
    resetAll,
    destroy: () => {
      resetAll();
      for (const btn of buttons) {
        btn.removeEventListener("click", onCopyClick);
      }
    },
  };
}
