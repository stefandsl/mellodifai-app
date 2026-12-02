import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  role: "admin" as "admin" | "member",
  headers: new Headers(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/headers", () => ({
  headers: async () => mock.headers,
}));
vi.mock("@/lib/auth", () => ({
  requireProfile: async () => ({
    user: { email: "owner@example.test" },
    profile: { id: "u", role: mock.role },
  }),
}));
vi.mock("@/lib/locale", () => ({ getLocale: async () => "it" }));
vi.mock("@/components/studio/studio-shell", () => ({
  StudioPage: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/components/locale-provider", () => ({
  useLocale: () => "it",
}));
vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));
vi.mock("./ambient-backdrop", () => ({
  useGlass: () => ({ enabled: false, setGlass: vi.fn() }),
}));
vi.mock("./worker-state", () => ({
  useWorkerState: () => ({
    providerKeys: { openrouter: false, kie: false },
  }),
}));

import SettingsPage from "@/app/(studio)/(app)/settings/page";

beforeEach(() => {
  mock.role = "admin";
  mock.headers = new Headers();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

it("shows the Windows 'Le tue chiavi' section only on desktop installs and only to admins (Finding 8)", async () => {
  // Cloud/VPS admin: no Windows Start menu key section.
  vi.stubEnv("MDF_DESKTOP", "");
  const { unmount: u1 } = render(await SettingsPage());
  expect(screen.queryByText("Le tue chiavi")).not.toBeInTheDocument();
  expect(screen.queryByText(/menu Start di Windows/u)).not.toBeInTheDocument();
  u1();

  // Desktop member: no Windows Start menu key section.
  vi.stubEnv("MDF_DESKTOP", "1");
  mock.role = "member";
  const { unmount: u2 } = render(await SettingsPage());
  expect(screen.queryByText("Le tue chiavi")).not.toBeInTheDocument();
  expect(screen.queryByText(/menu Start di Windows/u)).not.toBeInTheDocument();
  u2();

  // Desktop admin: sees the 'Le tue chiavi' section with key status.
  mock.role = "admin";
  render(await SettingsPage());
  expect(screen.getByText("Le tue chiavi")).toBeVisible();
  expect(screen.getByText(/menu Start di Windows/u)).toBeVisible();
  expect(screen.getByText("OpenRouter (bozza testi)")).toBeVisible();
  expect(screen.getByText("kie (Suno)")).toBeVisible();
});
