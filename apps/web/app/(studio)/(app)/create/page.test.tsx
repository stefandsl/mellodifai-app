// @vitest-environment node
import { expect, it, vi } from "vitest";
import { getRecipeBySlug } from "@/lib/site/recipes";
import CreatePage from "./page";

vi.mock("@/components/studio/create-layout", () => ({
  CreateLayout: () => null,
}));
vi.mock("@/lib/auth", () => ({
  requireProfile: async () => ({ supabase: {} }),
}));
vi.mock("@/lib/studio/clips", () => ({ loadClips: async () => [] }));

it("opens the composer with the published recipe selected", async () => {
  const slug = "group-chat-ballad";
  const page = await CreatePage({
    searchParams: Promise.resolve({ recipe: slug }),
  });
  expect(page.props.recipe).toEqual({
    title: getRecipeBySlug(slug)?.title,
    summary: getRecipeBySlug(slug)?.summary,
  });
});

it.each(
  [
    "unknown",
    "../group-chat-ballad",
    "group%2Dchat-ballad",
    ["group-chat-ballad", "unknown"],
  ].map((recipe) => ({ recipe })),
)("ignores invalid recipe selection %s", async ({ recipe }) => {
  const page = await CreatePage({ searchParams: Promise.resolve({ recipe }) });
  expect(page.props.recipe).toBeUndefined();
});
