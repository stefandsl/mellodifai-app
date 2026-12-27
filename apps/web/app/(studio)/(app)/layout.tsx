import { desktopMediaPreflight } from "@mellodifai/shared/media-tools";
import { headers } from "next/headers";
import { StudioShell } from "@/components/studio/studio-shell";
import { requireProfile } from "@/lib/auth";
import {
  isDesktopApp,
  resolveCustomEngineFolder,
  resolveProviderKeys,
} from "@/lib/provider-keys";
import { isRemote } from "@/lib/remote";
import { loadPlaylists } from "@/lib/studio/playlists";

export default async function PrivateLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { supabase, user, profile } = await requireProfile();
  const [{ data: worker }, playlists] = await Promise.all([
    supabase
      .from("workers")
      .select("id,last_seen,kie_balance,engines")
      .order("last_seen", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle(),
    loadPlaylists(supabase),
  ]);
  return (
    <StudioShell
      remote={isRemote(await headers())}
      email={user.email ?? ""}
      worker={{
        id: worker?.id ?? null,
        lastSeen: worker?.last_seen ?? null,
        balance: worker?.kie_balance ?? null,
        engines: worker?.engines ?? {},
        providerKeys: resolveProviderKeys(worker?.engines),
        customEngineFolder: resolveCustomEngineFolder(worker?.engines),
        isDesktop: isDesktopApp(),
        missingMedia: desktopMediaPreflight(),
        renderedAt: Date.now(),
      }}
      isAdmin={profile.role === "admin"}
      playlists={playlists}
    >
      {children}
    </StudioShell>
  );
}
