import { ROUTES, recipeHref } from "./nav";
import { publicUrl } from "./public-url";
import { getPublishedRecipes } from "./recipes";

export function publicDirectory() {
  const pages = Object.entries(ROUTES)
    .filter(([name, entry]) => entry.built && name !== "start")
    .map(([, entry]) => ({
      label: entry.route === "/" ? "MellodifAI" : entry.route.slice(1),
      url: publicUrl(entry.route),
    }));
  return [
    ...pages,
    ...getPublishedRecipes().map((recipe) => ({
      label: recipe.title.en,
      url: publicUrl(recipeHref(recipe.slug)),
    })),
  ];
}
