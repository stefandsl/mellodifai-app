import { publicPageRoutes } from "../../../../ops/lib/site-routes";
import { getPublishedGuides } from "./learn";
import { guideHref, recipeHref } from "./nav";
import { publicUrl } from "./public-url";
import { getPublishedRecipes } from "./recipes";

export function publicDirectory() {
  const pages = publicPageRoutes.map((route) => ({
    label: route === "/" ? "MellodifAI" : route.slice(1),
    url: publicUrl(route),
  }));
  return [
    ...pages,
    ...getPublishedGuides().map((guide) => ({
      label: guide.title.en,
      url: publicUrl(guideHref(guide.slug)),
    })),
    ...getPublishedRecipes().map((recipe) => ({
      label: recipe.title.en,
      url: publicUrl(recipeHref(recipe.slug)),
    })),
  ];
}
