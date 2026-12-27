import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { TimelineEditor } from "@/components/studio/video/timeline-editor";
import { requireProfile } from "@/lib/auth";
import { isRemote } from "@/lib/remote";
import { loadClips } from "@/lib/studio/clips";
import { timelineDraft } from "@/lib/studio/timeline";

export default async function TimelinePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (isRemote(await headers()) || !z.uuid().safeParse(id).success) notFound();
  const { supabase } = await requireProfile();
  const [clip] = await loadClips(supabase, 1, { ids: [id] });
  if (!clip) notFound();
  const draft = await timelineDraft(id);
  return (
    <TimelineEditor
      key={id}
      clip={{ title: clip.title, art: clip.art }}
      version={id}
      initial={draft}
    />
  );
}
