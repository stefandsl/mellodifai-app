import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { fakeDb } from "@/test/fake-supabase";
import {
  useMissingMedia,
  useWorkerState,
  WorkerProvider,
} from "./worker-state";

const mock = vi.hoisted(() => ({
  client: null as unknown,
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () =>
    mock.client ?? {
      from: () => {
        // The refresh after mount never resolves here: only the first render is under test.
        const chain = {
          select: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: () => new Promise(() => {}),
        };
        return chain;
      },
    },
}));

afterEach(() => {
  mock.client = null;
  vi.useRealTimers();
});

function Status() {
  const worker = useWorkerState();
  return (
    <div>
      <p>{worker.online ? "online" : "offline"}</p>
      <p data-testid="worker-id">{worker.id ?? "none"}</p>
      <p data-testid="worker-keys">{JSON.stringify(worker.providerKeys)}</p>
      <p data-testid="worker-custom-engine">
        {String(worker.customEngineFolder)}
      </p>
    </div>
  );
}

it("judges the first render with the server's clock, so it hydrates like the server drew it", () => {
  const renderedAt = Date.parse("2026-11-01T10:00:00Z");
  // The browser hydrates a minute after the server rendered: with the browser clock the
  // worker would look offline and the markup would not match.
  vi.useFakeTimers({ now: renderedAt + 60_000 });
  render(
    <WorkerProvider
      isAdmin
      initial={{
        id: "pc",
        lastSeen: new Date(renderedAt - 10_000).toISOString(),
        balance: 87,
        engines: {},
        renderedAt,
      }}
    >
      <Status />
    </WorkerProvider>,
  );
  expect(screen.getByText("online")).toBeInTheDocument();
});

it("prefers the newest non-null last_seen worker over a row with last_seen = null (Finding 7)", async () => {
  const db = fakeDb({
    workers: [
      {
        id: "stale-null-worker",
        last_seen: null,
        kie_balance: null,
        engines: {},
      },
      {
        id: "active-no-keys",
        last_seen: new Date().toISOString(),
        kie_balance: null,
        engines: { keys: { openrouter: false, kie: false } },
      },
    ],
  });
  mock.client = db.client;

  render(
    <WorkerProvider
      isAdmin
      initial={{
        id: null,
        lastSeen: null,
        balance: null,
        engines: {},
        renderedAt: Date.now(),
      }}
    >
      <Status />
    </WorkerProvider>,
  );

  await waitFor(() => {
    expect(screen.getByTestId("worker-id")).toHaveTextContent("active-no-keys");
  });
  expect(screen.getByTestId("worker-keys")).toHaveTextContent(
    '{"openrouter":false,"kie":false}',
  );
});

it("resets customEngineFolder to false when the refreshed worker row publishes customEngine: false", async () => {
  const db = fakeDb({
    workers: [
      {
        id: "desktop-worker",
        last_seen: new Date().toISOString(),
        kie_balance: null,
        engines: { customEngine: false },
      },
    ],
  });
  mock.client = db.client;

  render(
    <WorkerProvider
      isAdmin
      initial={{
        id: "desktop-worker",
        lastSeen: new Date().toISOString(),
        balance: null,
        engines: { customEngine: true },
        customEngineFolder: true,
        renderedAt: Date.now(),
      }}
    >
      <Status />
    </WorkerProvider>,
  );

  await waitFor(() => {
    expect(screen.getByTestId("worker-custom-engine")).toHaveTextContent(
      "false",
    );
  });
});

function MediaStatus() {
  const audio = useMissingMedia("audio", "en");
  const render = useMissingMedia("visualizer", "it");
  const remake = useMissingMedia("remake", "en");
  return <p>{JSON.stringify([audio, render, remake])}</p>;
}
it("only disables the feature using a quarantined tool, in the chosen language", () => {
  render(
    <WorkerProvider
      isAdmin
      initial={{
        id: "pc",
        lastSeen: null,
        balance: null,
        engines: {},
        renderedAt: 0,
        isDesktop: true,
        missingMedia: ["chrome-headless-shell"],
      }}
    >
      <MediaStatus />
    </WorkerProvider>,
  );
  expect(
    screen.getByText(
      /^\[null,"Mancano alcuni componenti multimediali.*",null\]$/u,
    ),
  ).toBeInTheDocument();
});
