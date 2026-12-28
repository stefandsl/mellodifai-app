import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
const actions = vi.hoisted(() => ({
  publishSocial: vi.fn(async () => ({ ok: false, error: "postiz_account" })),
  reopenPublication: vi.fn(async () => ({ ok: true })),
  cancelPublication: vi.fn(async () => ({ ok: true })),
  vetoLegacyPublication: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/app/actions/publishing", () => actions);

import { LocaleProvider } from "@/components/locale-provider";
import type { ScheduleView } from "@/lib/ops/defs/publishing";
import { scheduleView } from "@/test/api-cases";
import { PostizConnection, PostizSettings } from "./postiz-controls";
import { PublishDashboard } from "./publish-dashboard";

const defaults = {
  title: "API test",
  description: "",
  tags: ["pop"],
  thumbnail_text: "",
};
function view(over: Partial<ScheduleView> = {}): ScheduleView {
  const base = structuredClone(scheduleView) as unknown as ScheduleView;
  return { ...base, state: "draft", approval: null, ...over };
}
function dashboard(current: ScheduleView, past: ScheduleView[] = []) {
  return (
    <LocaleProvider value="it">
      <PublishDashboard
        versionId={current.version_id}
        songTitle="API test"
        canPublish
        thumbnailUrl={null}
        defaults={defaults}
        current={current}
        past={past}
      />
    </LocaleProvider>
  );
}
function show(current: ScheduleView) {
  return render(dashboard(current));
}

it("keeps local edits across an unchanged server refresh and displays a new saved draft", () => {
  const current = view();
  const { rerender } = show(current);
  const thumbnail = screen.getByLabelText("Testo della miniatura");
  fireEvent.change(thumbnail, { target: { value: "Pubblica adesso" } });
  rerender(dashboard(structuredClone(current)));
  expect(thumbnail).toHaveValue("Pubblica adesso");

  const updated = structuredClone(current);
  const destination = updated.destinations[0];
  if (!destination) throw new Error("fixture destination missing");
  destination.draft = { ...destination.draft, thumbnail_text: "Nuovo testo" };
  rerender(dashboard(updated));
  expect(thumbnail).toHaveValue("Nuovo testo");
});

it("shows why a plan cannot be approved when the thumbnail text has no base image", () => {
  const current = view();
  const destination = current.destinations[0];
  if (!destination) throw new Error("fixture destination missing");
  destination.draft = { ...destination.draft, thumbnail_text: "Ciao" };
  destination.problems = [{ field: "thumbnail_text", code: "no_base_image" }];
  show(current);
  expect(screen.getByTestId("lint-errors")).toHaveTextContent(
    "Testo della miniatura: manca l'immagine di base della miniatura",
  );
  expect(screen.getByRole("button", { name: "Programma" })).toBeDisabled();
});

it("shows that a video whose QA failed cannot be published, also while the draft is being edited", () => {
  const current = view();
  const destination = current.destinations[0];
  if (!destination) throw new Error("fixture destination missing");
  destination.problems = [{ field: "render", code: "qa_failed" }];
  const { container } = show(current);
  const reason = "Video: il controllo qualità non è passato";
  expect(screen.getByTestId("lint-errors")).toHaveTextContent(reason);
  expect(screen.getByRole("button", { name: "Programma" })).toBeDisabled();
  // An unsaved edit hides the problems of the saved draft, never the render's.
  const title = container.querySelector("#pub-title");
  if (!title) throw new Error("title field missing");
  fireEvent.change(title, { target: { value: "Un altro titolo" } });
  expect(screen.getByTestId("lint-errors")).toHaveTextContent(reason);
  expect(screen.getByRole("button", { name: "Programma" })).toBeDisabled();
});

it("says why a plan was held when the video's QA failed", () => {
  show(view({ state: "held", held_reason: "qa_failed" }));
  expect(
    screen.getByText(/controllo qualità di questo video non è passato/),
  ).toBeInTheDocument();
});

it("lets the owner send a held plan back to draft", async () => {
  show(view({ state: "held", held_reason: "thumbnail_missing" }));
  expect(screen.getByText(/manca l'immagine di base/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Rimetti in bozza" }));
  await waitFor(() =>
    expect(actions.reopenPublication).toHaveBeenCalledWith({
      schedule_id: scheduleView.schedule_id,
    }),
  );
});

it("offers the owner a veto on an old-flow YouTube schedule", async () => {
  const id = crypto.randomUUID();
  render(
    <LocaleProvider value="it">
      <PublishDashboard
        versionId={scheduleView.version_id}
        songTitle="API test"
        canPublish
        thumbnailUrl={null}
        defaults={defaults}
        current={null}
        past={[]}
        legacy={[
          {
            publication_id: id,
            video_id: "old-1",
            privacy: "scheduled",
            publish_at: "2026-12-01T10:00:00Z",
            upload_state: "uploaded",
          },
        ]}
      />
    </LocaleProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Veto: rendilo privato" }),
  );
  const dialog = await screen
    .findByRole("alertdialog")
    .catch(() => screen.findByRole("dialog"));
  const buttons = Array.from(dialog.querySelectorAll("button"));
  const confirm = buttons.find((b) =>
    /Veto|Conferma/u.test(b.textContent ?? ""),
  );
  if (!confirm) throw new Error("confirm button missing");
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(actions.vetoLegacyPublication).toHaveBeenCalledWith({
      publication_id: id,
    }),
  );
});

it("renders native publishing and Italian settings while checking Postiz, then shows the localized account controls", async () => {
  const account = {
    platform: "threads" as const,
    accountId: "account",
    label: "Canale",
    healthy: true,
  };
  const pending = Promise.withResolvers<{
    url: string;
    accounts: (typeof account)[];
    error: string;
  }>();
  render(
    <PostizConnection inspection={pending.promise}>
      <PostizSettings lang="it" />
      {dashboard(view({ state: "cancelled" }))}
    </PostizConnection>,
  );
  expect(
    screen.getByText("Verifica la connessione e salva"),
  ).toBeInTheDocument();
  expect(
    screen.getAllByText("Verifica della connessione a Postiz in corso…"),
  ).toHaveLength(2);
  expect(screen.getByText("Nuovo piano")).toBeInTheDocument();
  pending.resolve({ url: "", accounts: [account], error: "postiz_auth" });
  expect(
    await screen.findByText(
      "Postiz ha rifiutato la chiave API. Verifica i permessi.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Didascalia")).toBeInTheDocument();
  expect(
    screen.getByText("Pubblica sugli account selezionati"),
  ).toBeInTheDocument();
});

it("lets the owner select the cancelled unknown account and localizes submission errors", async () => {
  const account = {
    platform: "threads" as const,
    accountId: "unknown-account",
    label: "Threads owner",
    healthy: true,
  };
  const accepted = {
    ...account,
    accountId: "published-account",
    label: "Published owner",
  };
  const schedule = view({ state: "cancelled" });
  schedule.events = [
    {
      at: schedule.created_at,
      kind: "cancelled",
      actor: "session",
      detail: {},
    },
  ];
  const base = schedule.destinations[0];
  if (!base) throw new Error("fixture destination missing");
  schedule.destinations = [account, accepted].map((a) => ({
    ...base,
    provider: "postiz",
    platform: a.platform,
    destination_id: a.accountId,
    account_id: a.accountId,
    state: a === account ? "unknown" : "published",
  }));
  render(
    <PostizConnection
      inspection={Promise.resolve({
        url: "",
        accounts: [account, accepted],
        error: "",
      })}
    >
      {dashboard(schedule)}
    </PostizConnection>,
  );
  fireEvent.click(
    await screen.findByRole("checkbox", { name: /Threads owner/ }),
  );
  expect(
    screen.queryByRole("checkbox", { name: /Published owner/ }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Pubblica sugli account selezionati" }),
  );
  expect(
    await screen.findByText("Ricollega questo account in Postiz."),
  ).toBeInTheDocument();
});

it("lets the owner confirm an agent cancellation after checking the unknown Postiz post", async () => {
  const schedule = view({ state: "cancelled" });
  const dest = schedule.destinations[0];
  if (!dest) throw new Error("fixture destination missing");
  Object.assign(dest, { provider: "postiz", state: "unknown" });
  schedule.events = [
    { at: schedule.created_at, kind: "cancelled", actor: "pat", detail: {} },
  ];
  Object.assign(dest, { account_id: "owner-current", platform: "threads" });
  const past = structuredClone(schedule);
  past.schedule_id = crypto.randomUUID();
  past.destinations = [
    { ...dest, account_id: "owner-past", platform: "linkedin" },
  ];
  await act(async () => {
    render(
      <PostizConnection
        inspection={Promise.resolve({
          url: "",
          error: "",
          accounts: [
            {
              accountId: "owner-current",
              label: "Newsroom",
              platform: "threads",
              healthy: true,
            },
            {
              accountId: "owner-past",
              label: "Press desk",
              platform: "linkedin",
              healthy: true,
            },
          ],
        })}
      >
        {dashboard(schedule, [past])}
      </PostizConnection>,
    );
  });
  const currentCard = screen
    .getByTestId("publish-state")
    .closest('[data-slot="card"]');
  const confirm = /Ho verificato Postiz: consenti un nuovo piano/;
  if (!(currentCard instanceof HTMLElement)) throw Error("missing status card");
  const currentButton = within(currentCard).getByRole("button", {
    name: confirm,
  });
  expect(currentButton).toHaveAccessibleName(/Newsroom \(Threads\)/);
  await act(async () => {
    fireEvent.click(currentButton);
  });
  expect(actions.cancelPublication).toHaveBeenCalledWith({
    schedule_id: schedule.schedule_id,
  });
  const historyButton = screen.getByRole("button", {
    name: /Press desk \(LinkedIn\)/,
  });
  expect(historyButton).toHaveAccessibleName(confirm);
  expect(
    historyButton.closest('[data-slot="card"]')?.closest("li"),
  ).toBeTruthy();
  expect(historyButton).toBeEnabled();
  await act(async () => {
    fireEvent.click(historyButton);
  });
  expect(actions.cancelPublication).toHaveBeenLastCalledWith({
    schedule_id: past.schedule_id,
  });
});
