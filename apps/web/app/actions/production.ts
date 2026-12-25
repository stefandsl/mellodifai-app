"use server";

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { headers } from "next/headers";

import { requireProfile } from "@/lib/auth";
import { ownerStudio } from "@/lib/production/access";
import {
  changeWorkspace,
  requestSchema,
  type Workspace,
  withIdeas,
} from "@/lib/production/model";
import { cancelRender, queueRender } from "@/lib/production/render";
import {
  commitWorkspace,
  readCatalog,
  readWorkspace,
} from "@/lib/production/store";

import { isRemote } from "@/lib/remote";

type Saved =
  | { ok: true; state: Workspace }
  | { ok: false; reason: "access" | "changed" | "invalid" | "storage" };

export async function renderStudioVideo(intent: unknown) {
  if (isRemote(await headers())) return;
  const { user, profile } = await requireProfile();
  const root = await ownerStudio(await headers(), user.email, profile.role);
  if (!root) return "access";
  try {
    return await queueRender(root, user.id, intent);
  } catch {
    return "storage";
  }
}
export async function cancelStudioVideo(id: string) {
  if (isRemote(await headers())) return;
  const { user, profile } = await requireProfile();
  const root = await ownerStudio(await headers(), user.email, profile.role);
  if (!root) return false;
  return cancelRender(root, user.id, id).catch(() => false);
}

export async function saveReview(input: unknown): Promise<Saved> {
  if (isRemote(await headers())) return { ok: false, reason: "access" };
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { revision, edition: id, fingerprint, change } = parsed.data;
  const { supabase, user, profile } = await requireProfile();
  const root = await ownerStudio(await headers(), user.email, profile.role);
  if (!root) return { ok: false, reason: "access" };
  const dir = join(root, "reviews", user.id);
  try {
    const [{ catalog }, state] = await Promise.all([
      readCatalog(root),
      readWorkspace(dir),
    ]);
    if (revision !== state.revision) return { ok: false, reason: "changed" };
    const families = withIdeas(catalog.families, state);
    const edition = families
      .flatMap((f) => f.editions)
      .find((e) => e.id === id);
    if (change.type === "idea") {
      const group = change.idea.family;
      if (group && !families.some((f) => f.id === group))
        return { ok: false, reason: "invalid" };
    } else if (!edition || edition.fingerprint !== fingerprint)
      return { ok: false, reason: "changed" };
    if (change.type === "link") {
      const { data } = await supabase
        .from("projects")
        .select("id")
        .eq("id", change.project)
        .eq("owner_id", user.id)
        .maybeSingle();
      if (
        !data ||
        Object.values(state.reviews).some(
          (r) => r.linkedProject === change.project,
        )
      )
        return { ok: false, reason: "invalid" };
    }
    let next: Workspace;
    try {
      next = changeWorkspace(state, edition, change, randomUUID, () =>
        new Date().toISOString(),
      );
    } catch {
      return { ok: false, reason: "invalid" };
    }
    return (await commitWorkspace(dir, next))
      ? { ok: true, state: next }
      : { ok: false, reason: "changed" };
  } catch {
    return { ok: false, reason: "storage" };
  }
}
