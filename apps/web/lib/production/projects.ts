import type { Clip } from "../studio/clips";
import type { Edition, Family, Recording } from "./model";

// The app remains the authority for jobs, account permissions and billable decisions.
// Do not persist signed URLs, copy library media, or create a second approval record.
export function projectFamilies(clips: Clip[]): Family[] {
  const groups = new Map<string, Family>();
  for (const clip of clips) {
    if (!clip.projectId) continue;
    const id = `project-${clip.projectId}`;
    const family = groups.get(id) ?? {
      id,
      title: clip.title || clip.prompt,
      concept: clip.prompt,
      editions: [],
    };
    const full = clip.visualizers?.find((v) => v.aspect === "16:9" && v.url);
    const vertical = clip.visualizers?.find(
      (v) => v.aspect === "9:16" && v.url,
    );
    const takes = clip.takes.filter(
      (t) => t.audioUrl || t.id === clip.chosenTakeId,
    );
    const items = takes.length
      ? takes
      : clip.videoUrl || clip.audioUrl || full?.url
        ? [null]
        : [];
    const recordings = items.map((take, index): Recording => {
      const chosen =
        !take ||
        take.id === clip.chosenTakeId ||
        (!clip.chosenTakeId && items.length === 1);
      const sync = take?.timing ?? (chosen ? clip.timing : null);
      return {
        id: take?.id ?? clip.id,
        title: String.fromCharCode(65 + index),
        audio:
          take?.audioUrl ?? (chosen ? (clip.audioUrl ?? undefined) : undefined),
        video: chosen ? (clip.videoUrl ?? full?.url ?? undefined) : undefined,
        short: chosen
          ? (clip.hookUrl ?? vertical?.url ?? undefined)
          : undefined,
        cover: clip.coverUrl ?? full?.posterUrl ?? undefined,
        waveform: [],
        scenes: [],
        lines:
          sync?.lines.map((l, i) => ({
            id: `sync-${i}`,
            text: l.text,
            start: l.start,
            end: l.end,
            section: "",
          })) ?? [],
      };
    });
    const edition: Edition = {
      id: `version-${clip.id}`,
      title: clip.title || clip.prompt,
      locale: clip.lang,
      fingerprint: clip.updatedAt,
      template: clip.model,
      lyrics: clip.lyrics,
      style: clip.style,
      recordings,
      questions: [],
      source: {
        projectId: clip.projectId,
        href: clip.href,
        status: clip.status,
        queue: clip.queuePosition,
        chosen: clip.chosenTakeId,
      },
    };
    family.editions.push(edition);
    groups.set(id, family);
  }
  return [...groups.values()];
}
