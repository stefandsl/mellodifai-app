import { initShell } from "./shell";

initShell();
const form = document.querySelector<HTMLFormElement>('form[action="/welcome"]');
if (form) {
  const submit = form.querySelector<HTMLButtonElement>(".welcome-submit");
  const sync = () => {
    if (submit) submit.disabled = !form.querySelector("input:checked");
  };
  sync();
  form.addEventListener("change", sync);
  window.addEventListener("pageshow", sync);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (!event.repeat && form.checkValidity()) form.requestSubmit();
    }
  });
}
