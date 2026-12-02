import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  role: "admin" as "admin" | "member",
  worker: {
    id: "w",
    last_seen: null as string | null,
    kie_balance: 60 as number | null,
    engines: {} as Record<string, unknown>,
  },
}));
vi.mock("@/lib/auth", () => ({
  requireProfile: async () => ({
    profile: { id: "u", role: mock.role },
    supabase: {
      from: () => ({
        select: () => ({
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({
                data: mock.worker,
              }),
            }),
          }),
        }),
      }),
    },
  }),
}));
vi.mock("@/lib/locale", () => ({ getLocale: async () => "it" }));

import CreditsPage from "./page";

beforeEach(() => {
  mock.role = "admin";
  mock.worker = {
    id: "w",
    last_seen: null,
    kie_balance: 60,
    engines: { keys: { openrouter: true, kie: true } },
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it("tells the admin that local engines are free and leave the kie balance alone", async () => {
  render(await CreditsPage());
  expect(screen.getByText(/canzoni ancora possibili/u)).toBeVisible();
  expect(screen.getByText(/ACE-Step e YuE2 girano sul tuo PC/u)).toBeVisible();
});

it("says nothing about local engines to anyone else", async () => {
  mock.role = "member";
  render(await CreditsPage());
  expect(screen.getByText(/canzoni ancora possibili/u)).toBeVisible();
  expect(screen.queryByText(/ACE-Step/u)).not.toBeInTheDocument();
});

it("guides the desktop admin to add a kie key via Windows Start menu when kie key is missing", async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  mock.worker = {
    id: "w",
    last_seen: null,
    kie_balance: null,
    engines: { keys: { openrouter: false, kie: false } },
  };
  render(await CreditsPage());
  expect(screen.getByText("Aggiungi la tua chiave kie")).toBeVisible();
  expect(screen.getByText(/menu Start di Windows/u)).toBeVisible();
  expect(screen.getByRole("link", { name: "Le tue chiavi" })).toHaveAttribute(
    "href",
    "/settings#keys",
  );
  expect(
    screen.queryByText(/canzoni ancora possibili/u),
  ).not.toBeInTheDocument();
});

it("hides Windows-only key copy on non-desktop installs and shows members a neutral line (Finding 8)", async () => {
  vi.stubEnv("MDF_DESKTOP", "");

  // Non-desktop install with no key report and no balance yet: does not claim kie key is missing.
  mock.role = "admin";
  mock.worker = {
    id: "w",
    last_seen: null,
    kie_balance: null,
    engines: {},
  };
  const { unmount: u1 } = render(await CreditsPage());
  expect(
    screen.queryByText("Aggiungi la tua chiave kie"),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/menu Start di Windows/u)).not.toBeInTheDocument();
  u1();

  // Non-desktop admin when worker explicitly reports kie: false: no Windows Start menu text.
  mock.worker = {
    id: "w",
    last_seen: null,
    kie_balance: null,
    engines: { keys: { openrouter: true, kie: false } },
  };
  const { unmount: u2 } = render(await CreditsPage());
  expect(screen.getByText("Aggiungi la tua chiave kie")).toBeVisible();
  expect(screen.queryByText(/menu Start di Windows/u)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Le tue chiavi" }),
  ).not.toBeInTheDocument();
  u2();

  // Member when kie key is missing (even on desktop): neutral line, never told to add keys.
  vi.stubEnv("MDF_DESKTOP", "1");
  mock.role = "member";
  render(await CreditsPage());
  expect(
    screen.getByText(
      "Il saldo kie non è al momento configurato su questa installazione.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByText("Aggiungi la tua chiave kie"),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/menu Start di Windows/u)).not.toBeInTheDocument();
});

it("explains the missing OpenRouter key at #openrouter for server admins and hides it from members (T53 item 5)", async () => {
  vi.stubEnv("MDF_DESKTOP", "");
  mock.role = "admin";
  mock.worker = {
    id: "w",
    last_seen: null,
    kie_balance: 60,
    engines: { keys: { openrouter: false, kie: true } },
  };
  const { container, unmount } = render(await CreditsPage());
  const section = container.querySelector("#openrouter");
  expect(section).not.toBeNull();
  expect(section).toHaveTextContent("Aggiungi la chiave OpenRouter");
  expect(section).toHaveTextContent(/worker del server/u);
  expect(section).not.toHaveTextContent(/menu Start di Windows/u);
  unmount();

  mock.role = "member";
  const member = render(await CreditsPage());
  expect(member.container.querySelector("#openrouter")).toBeNull();
  expect(
    screen.queryByText("Aggiungi la chiave OpenRouter"),
  ).not.toBeInTheDocument();
});
