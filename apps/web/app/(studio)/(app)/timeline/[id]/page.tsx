import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { TimelineEditor } from "@/components/studio/video/timeline-editor";
import { isRemote } from "@/lib/remote";
import { timelineDraft } from "@/lib/studio/timeline";

export default async function TimelinePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (isRemote(await headers()) || !z.uuid().safeParse(id).success) notFound();
  const draft = await timelineDraft(id).catch(() => null);
  if (!draft) notFound();
  return <TimelineEditor key={id} version={id} initial={draft} />;
}
