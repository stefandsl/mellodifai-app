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

const paidWarning = "Check the kie dashboard before trying again";
it.each([
  ["kie_submission_unknown", paidWarning],
  [
    "Non so se kie ha ricevuto la richiesta: controlla la dashboard di kie prima di riprovare.",
    paidWarning,
  ],
  ["kie submission state unknown, check the kie dashboard", paidWarning],
  ...[
    "kie ha rifiutato la richiesta: nessun credito è stato usato. Guarda il log del lavoro.",
    "Il saldo kie è di 3 crediti: ne servono 5. Nessun credito è stato usato.",
    "L'audio è troppo corto per un video",
    "storage almost full: delete old projects or upgrade",
  ].map((text) => [text, text]),
])("shows actionable bundled worker error %s", (text, expected) => {
  render(
    <LocaleProvider value="en">
      <WorkerStateProvider value={{ ...NO_WORKER, isDesktop: true }}>
        <ErrorDetails text={text} />
      </WorkerStateProvider>
    </LocaleProvider>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent(expected);
});

it.each([false, true])(
  "preserves diagnostic names for custom or hosted engines (%s)",
  (customEngineFolder) => {
    const view = (text: string) => (
      <LocaleProvider value="en">
        <WorkerStateProvider
          value={{
            ...NO_WORKER,
            isDesktop: customEngineFolder,
            customEngineFolder,
          }}
        >
          <ErrorDetails text={text} />
        </WorkerStateProvider>
      </LocaleProvider>
    );
    const panel = render(view("Missing required component: publish/yt.py"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Missing required component: yt.py",
    );
    panel.rerender(view("python exited 1: codec rejected input"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "python exited 1: codec rejected input",
    );
  },
);

it.each(["en", "it"] as const)(
  "localizes old uncertain kie rows in %s on every engine",
  (lang) => {
    const panel = render(null);
    for (const [isDesktop, customEngineFolder] of [
      [false, false],
      [true, true],
      [true, false],
    ]) {
      for (const raw of [
        "Non so se kie ha ricevuto la richiesta: controlla la dashboard di kie prima di riprovare.",
        "kie submission state unknown: resolve it in the kie dashboard first",
        "generate: attempt 1 outcome unknown, ledger held at 5 credits until checked on the kie dashboard: disconnected",
      ]) {
        panel.rerender(
          <LocaleProvider value={lang}>
            <WorkerStateProvider
              value={{ ...NO_WORKER, isDesktop, customEngineFolder }}
            >
              <ErrorDetails text={raw} />
            </WorkerStateProvider>
          </LocaleProvider>,
        );
        expect(screen.getByRole("alert")).toHaveTextContent(
          lang === "it"
            ? "Controlla la dashboard di kie prima di riprovare."
            : "Check the kie dashboard before trying again.",
        );
      }
    }
  },
);
