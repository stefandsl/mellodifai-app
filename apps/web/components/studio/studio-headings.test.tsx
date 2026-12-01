import { render, screen } from "@testing-library/react";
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

import LibraryPage from "@/app/(studio)/(app)/library/page";

it("/create exposes an accessible h1 heading", () => {
  render(
    <LocaleProvider value="it">
      <WorkerStateProvider value={NO_WORKER}>
        <CreateLayout clips={[]} />
      </WorkerStateProvider>
    </LocaleProvider>,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Crea" }),
  ).toBeInTheDocument();
});

it("/library exposes an accessible h1 heading in library, trash, and videos tabs", async () => {
  const { unmount } = render(
    <LocaleProvider value="it">
      {await LibraryPage({ searchParams: Promise.resolve({}) })}
    </LocaleProvider>,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Libreria" }),
  ).toBeInTheDocument();
  unmount();

  const trash = render(
    <LocaleProvider value="it">
      {await LibraryPage({ searchParams: Promise.resolve({ tab: "trash" }) })}
    </LocaleProvider>,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Cestino" }),
  ).toBeInTheDocument();
  trash.unmount();

  render(
    <LocaleProvider value="it">
      {await LibraryPage({ searchParams: Promise.resolve({ tab: "videos" }) })}
    </LocaleProvider>,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Video" }),
  ).toBeInTheDocument();
});
