import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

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

it("guides the user to add a kie key instead of showing empty dashes when kie key is missing", async () => {
  mock.worker = {
    id: "w",
    last_seen: null,
    kie_balance: null,
    engines: { keys: { openrouter: false, kie: false } },
  };
  render(await CreditsPage());
  expect(screen.getByText("Aggiungi la tua chiave kie")).toBeVisible();
  expect(screen.getByRole("link", { name: "Le tue chiavi" })).toHaveAttribute(
    "href",
    "/settings#keys",
  );
  expect(
    screen.queryByText(/canzoni ancora possibili/u),
  ).not.toBeInTheDocument();
});
