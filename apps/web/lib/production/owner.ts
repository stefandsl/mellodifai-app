import { createClient } from "@/lib/supabase/server";
import { desktopRoot, ownerStudio } from "./access";

// Media and render routes return a uniform not-found response, including when
// the desktop owner is signed out. A login redirect must never become media.
export async function desktopViewer(headers: Headers) {
  if (!desktopRoot(headers, process.env)) return;
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return;
  const { data: profile } = await db
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const studio = await ownerStudio(headers, user.email, profile?.role);
  if (studio) return { studio, owner: user.id };
}
