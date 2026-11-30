import { initShell } from "./shell";

export function initDemo(root: HTMLElement) {
  const pane = root.parentElement?.querySelector(".auth-pane");
  if (pane) {
    const narrow = matchMedia("(max-width: 700px)");
    const syncOrder = () => {
      if (narrow.matches) {
        if (root.nextElementSibling !== pane) pane.before(root);
      } else if (pane.nextElementSibling !== root) {
        pane.after(root);
      }
    };
    syncOrder();
    narrow.addEventListener("change", syncOrder);
  }
  const chips = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-demo-prompt]"),
  ];
  const output = root.querySelector<HTMLElement>("[data-typing]");
  const description = root.querySelector<HTMLElement>("[data-description]");
  if (!output || !description || !chips.length) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let timer = 0;
  let manual = false;
  let length = 0;
  const render = () => {
    window.clearTimeout(timer);
    const prompt = chips[index].dataset.demoPrompt ?? "";
    description.textContent = prompt;
    for (const chip of chips)
      chip.setAttribute("aria-pressed", String(chip === chips[index]));
    if (reduced.matches) length = prompt.length;
    output.textContent = prompt.slice(0, length);
    if (document.hidden || reduced.matches) return;
    if (length < prompt.length) {
      timer = window.setTimeout(() => {
        length++;
        render();
      }, 42);
    } else if (!manual) {
      timer = window.setTimeout(() => {
        index = (index + 1) % chips.length;
        length = 0;
        render();
      }, 3200);
    }
  };
  for (const [i, chip] of chips.entries()) {
    chip.addEventListener("click", () => {
      manual = true;
      index = i;
      length = 0;
      render();
    });
  }
  root.addEventListener("focusin", () => {
    manual = true;
    render();
  });
  document.addEventListener("visibilitychange", render);
  reduced.addEventListener("change", render);
  render();
}

export function initAuthForm(form: HTMLFormElement) {
  const code = form.elements.namedItem("code") as HTMLInputElement;
  const verify = form.querySelector<HTMLButtonElement>('[value="verify"]');
  const send = form.querySelector<HTMLButtonElement>('[value="send"]');
  const status = form.querySelector<HTMLElement>('[role="status"]');
  if (!code || !verify || !send || !status) return;
  let pending = false;
  const sync = () => {
    send.disabled = pending;
    verify.disabled = pending || !/^\d{6}$/u.test(code.value);
  };
  code.addEventListener("input", sync);
  sync();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending) return;
    const intent = event.submitter === verify ? "verify" : "send";
    const fields = new URLSearchParams({
      intent,
      email: (form.elements.namedItem("email") as HTMLInputElement).value,
    });
    if (intent === "verify") fields.set("code", code.value);
    pending = true;
    sync();
    try {
      const response = await fetch(location.pathname + location.search, {
        method: "POST",
        body: fields,
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error("Request failed");
      const result = await response.json();
      if (result.destination) location.assign(result.destination);
      else status.textContent = result.notice;
    } catch {
      status.textContent = form.dataset.unavailable ?? "";
    } finally {
      pending = false;
      sync();
    }
  });
}

if (
  typeof window !== "undefined" &&
  !("__SITE_ISLAND_MANUAL_INIT__" in window)
) {
  initShell();
  const demo = document.querySelector<HTMLElement>(".auth-demo");
  if (demo) initDemo(demo);
  const form = document.querySelector<HTMLFormElement>("[data-auth-form]");
  if (form) initAuthForm(form);
}
