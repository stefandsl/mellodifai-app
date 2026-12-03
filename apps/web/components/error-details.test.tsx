import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ErrorDetails } from "./error-details";
import { LocaleProvider } from "./locale-provider";
import { NO_WORKER, WorkerStateProvider } from "./studio/worker-state";

it("uses custom engine folder copy when worker reports a custom engine folder (T53 item 4)", () => {
  const raw =
    "ENOENT: no such file or directory, open 'F:\\MyEngine\\versions\\it\\lyrics.txt'";
  const { rerender } = render(
    <LocaleProvider value="it">
      <WorkerStateProvider value={{ ...NO_WORKER, customEngineFolder: false }}>
        <ErrorDetails text={raw} />
      </WorkerStateProvider>
    </LocaleProvider>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    /programma di installazione/u,
  );

  rerender(
    <LocaleProvider value="it">
      <WorkerStateProvider value={{ ...NO_WORKER, customEngineFolder: true }}>
        <ErrorDetails text={raw} />
      </WorkerStateProvider>
    </LocaleProvider>,
  );
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent(/cartella del motore che hai scelto/u);
  expect(alert).not.toHaveTextContent(/programma di installazione/u);
});

it.each(["en", "it"] as const)(
  "keeps raw failure details in the hosted view and explains uncertain desktop submissions in %s",
  (lang) => {
    const raw = "outcome unknown from generate.mjs";
    const view = (isDesktop: boolean) => (
      <LocaleProvider value={lang}>
        <WorkerStateProvider value={{ ...NO_WORKER, isDesktop }}>
          <ErrorDetails text={raw} />
        </WorkerStateProvider>
      </LocaleProvider>
    );
    const { rerender } = render(view(false));
    expect(screen.getByRole("alert")).toHaveTextContent(raw);
    rerender(view(true));
    expect(screen.getByRole("alert").textContent).toBe(
      lang === "it"
        ? "Esito dell’invio incerto. Verifica sul sito del servizio prima di riprovare."
        : "Submission outcome unknown. Check the service before trying again.",
    );
  },
);
