import { render, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/locale-provider";
import { CreateLayout } from "./create-layout";
import { NO_WORKER, WorkerStateProvider } from "./worker-state";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/auth", () => ({
  requireProfile: async () => ({
    supabase: {},
    user: { email: "a@example.test" },
    profile: { id: "u", role: "admin" },
  }),
}));
vi.mock("@/lib/locale", () => ({ getLocale: async () => "it" }));
vi.mock("@/lib/studio/clips", () => ({
  loadClips: async () => [],
  isGenerating: () => false,
  needsAction: () => false,
}));
vi.mock("@/components/studio/feed/use-live-refresh", () => ({
  useLiveRefresh: () => {},
}));
vi.mock("./create/create-panel", () => ({
  CreatePanel: () => <div data-testid="create-panel-stub" />,
}));
vi.mock("./feed/workspace-feed", () => ({
  WorkspaceFeed: () => <div data-testid="workspace-feed-stub" />,
}));

import LibraryPage from "@/app/(studio)/(app)/library/page";

function expectAccessibleH1(container: HTMLElement, name: string) {
  expect(
    within(container).getByRole("heading", { level: 1, name }),
  ).toBeInTheDocument();
}

it("/create exposes an accessible h1 heading", () => {
  const { container } = render(
    <LocaleProvider value="it">
      <WorkerStateProvider value={NO_WORKER}>
        <CreateLayout clips={[]} />
      </WorkerStateProvider>
    </LocaleProvider>,
  );
  expectAccessibleH1(container, "Crea");
});

it("/library exposes an accessible h1 heading in library, trash, and videos tabs", async () => {
  const library = render(
    <LocaleProvider value="it">
      {await LibraryPage({ searchParams: Promise.resolve({}) })}
    </LocaleProvider>,
  );
  expectAccessibleH1(library.container, "Libreria");
  library.unmount();

  const trash = render(
    <LocaleProvider value="it">
      {await LibraryPage({ searchParams: Promise.resolve({ tab: "trash" }) })}
    </LocaleProvider>,
  );
  expectAccessibleH1(trash.container, "Cestino");
  trash.unmount();

  const videos = render(
    <LocaleProvider value="it">
      {await LibraryPage({ searchParams: Promise.resolve({ tab: "videos" }) })}
    </LocaleProvider>,
  );
  expectAccessibleH1(videos.container, "Video");
});
