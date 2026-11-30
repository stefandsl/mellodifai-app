import { CreateLayout } from "@/components/studio/create-layout";
import { requireProfile } from "@/lib/auth";
import { getRecipeBySlug } from "@/lib/site/recipes";
import { loadClips } from "@/lib/studio/clips";

export default async function CreatePage({
  searchParams,
}: {
  searchParams: Promise<{ recipe?: string | string[] }>;
}) {
  const { supabase } = await requireProfile();
  const { recipe: slug } = await searchParams;
  const recipe = typeof slug === "string" ? getRecipeBySlug(slug) : null;
  return (
    <CreateLayout
      clips={await loadClips(supabase)}
      recipe={
        recipe ? { title: recipe.title, summary: recipe.summary } : undefined
      }
    />
  );
}
