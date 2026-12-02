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
