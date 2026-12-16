import { join } from "node:path";
import { headers } from "next/headers";

import { ProductionStudio } from "@/components/studio/production/studio";
import { requireProfile } from "@/lib/auth";
import { ownerStudio } from "@/lib/production/access";
import { emptyWorkspace } from "@/lib/production/model";
import { projectFamilies } from "@/lib/production/projects";
import {
  emptyCatalog,
  readCatalog,
  readWorkspace,
} from "@/lib/production/store";
import { loadClips } from "@/lib/studio/clips";

export const metadata = { title: "Regia | MellodifAI" };

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ v?: string }>;
}) {
  const { supabase, user, profile } = await requireProfile();
  const root = await ownerStudio(await headers(), user.email, profile.role);
  const local = root
    ? Promise.all([
        readCatalog(root),
        readWorkspace(join(root, "reviews", user.id)),
      ])
        .then(([{ catalog }, state]) => ({ catalog, state }))
        .catch(() => null)
    : null;
  const [clips, saved] = await Promise.all([loadClips(supabase, 500), local]);
  return (
    <ProductionStudio
      catalog={saved?.catalog ?? emptyCatalog()}
      initial={saved?.state ?? emptyWorkspace()}
      requested={(await searchParams).v}
      projects={projectFamilies(clips)}
      isLocal={!!saved}
      hasStorageError={!!root && !saved}
    />
  );
}
