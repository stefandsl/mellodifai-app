import { t } from "@mellodifai/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { initAuthForm } from "@/lib/site/islands/auth";
import { LoginForm } from "./login-form";

const post = vi.fn();
function setup(lang: "it" | "en", next: string) {
  history.replaceState(null, "", `/login?next=${encodeURIComponent(next)}`);
  const view = render(<LoginForm lang={lang} />);
  const form = view.container.querySelector("form");
  if (!form) throw new Error("Missing login form");
  initAuthForm(form);
}
function respond(notice: string) {
  post.mockResolvedValue(Response.json({ notice }));
}
beforeEach(() => {
  post.mockReset();
  vi.stubGlobal("fetch", post);
});
afterEach(() => vi.unstubAllGlobals());
it("keeps a usable login form when the request cannot reach the server", async () => {
  post.mockRejectedValue(new TypeError("Failed to fetch"));
  setup("it", "/create");
  fireEvent.change(screen.getByLabelText("Indirizzo email"), {
    target: { value: "person@example.test" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Invia link di accesso" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      t("it", "auth.unavailable"),
    ),
  );
});
it.each(["it", "en"] as const)(
  "sends the email and next to the server and shows a neutral notice in %s",
  async (lang) => {
    respond(t(lang, "auth.sent"));
    setup(lang, "/consent?uid=flow");
    fireEvent.change(screen.getByLabelText(t(lang, "auth.email")), {
      target: { value: "person@example.test" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: t(lang, "auth.sendLink") }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        t(lang, "auth.sent"),
      ),
    );
    expect(post.mock.calls[0][0]).toBe("/login?next=%2Fconsent%3Fuid%3Dflow");
    expect(Object.fromEntries(post.mock.calls[0][1].body)).toEqual({
      intent: "send",
      email: "person@example.test",
    });
  },
);

it("submits a code without requesting another email and displays verification errors", async () => {
  respond("Codice non valido");
  setup("it", "/library");
  fireEvent.change(screen.getByLabelText("Indirizzo email"), {
    target: { value: "person@example.test" },
  });
  fireEvent.input(screen.getByLabelText("Codice a 6 cifre"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Accedi con il codice" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Codice non valido"),
  );
  expect(post).toHaveBeenCalledTimes(1);
  expect(Object.fromEntries(post.mock.calls[0][1].body)).toEqual({
    intent: "verify",
    email: "person@example.test",
    code: "123456",
  });
});

it("shows server rate limits without exposing provider errors", async () => {
  respond("Troppi tentativi. Riprova tra poco.");
  setup("it", "/create");
  fireEvent.change(screen.getByLabelText("Indirizzo email"), {
    target: { value: "person@example.test" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Invia link di accesso" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Troppi tentativi. Riprova tra poco.",
    ),
  );
});
