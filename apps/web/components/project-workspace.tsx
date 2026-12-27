"use client";
import {
  type LyricPack,
  resolveSongVideo,
  type Stage,
  t,
  type VersionStatus,
} from "@mellodifai/shared";
import { useState } from "react";
import {
  approveLyrics,
  approveVideo,
  backToLyrics,
  generateAgain,
  pickTake,
  rerenderVideo,
  resolveKieSubmission,
  resolveUpload,
  retryStage,
  setPrivacy,
  setSongVideo,
  uploadPrivate,
} from "@/app/actions/checkpoints";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { publicationDefaults } from "@/lib/publication-defaults";
import { localCostSentence } from "@/lib/studio/engines";
import { st } from "@/lib/studio/i18n";
import { ConfirmDialog } from "./confirm-dialog";
import { ErrorDetails } from "./error-details";
import { useLocale } from "./locale-provider";
import { LyricEditor } from "./lyric-editor";
import { PublishConfirmDialog } from "./publish-confirm-dialog";
import { pt } from "./studio/publishing/copy";
import { useDesktopFeatureReason, useLocalCost } from "./studio/worker-state";
import { SubmissionResolution } from "./submission-resolution";
import { type Take, TakePicker } from "./take-picker";
import { useAction } from "./use-action";
export type RenderPreview = {
  id: string;
  kind: string;
  aspect?: string | null;
  previewUrl: string | null;
  qa_results: {
    gates?: { name: string; pass: boolean; value: unknown }[];
    assets?: {
      lyric_pack?: LyricPack;
      lang?: string;
      mood?: string;
      storyboard_sections?: unknown;
      metadata?: Partial<ReturnType<typeof publicationDefaults>>;
      visualizer_params?: unknown;
    };
  };
};
export type PublicationView = {
  upload_state?: string;
  id: string;
  youtube_video_id: string | null;
  privacy: "public" | "unlisted" | "scheduled" | "private";
  metadata?: { title?: string };
};
export type WorkspaceVersion = {
  id: string;
  lang: string;
  status: VersionStatus;
  lyric_pack: LyricPack | null;
  generation_count: number;
  render_attempt: number;
  storyboard_sections?: unknown;
  kie_submit_state?: string | null;
  kie_task_id?: string | null;
  kie_task_state?: string | null;
};
function StoryboardSummary({
  sections,
  lang,
}: {
  sections: unknown;
  lang: "it" | "en";
}) {
  if (!Array.isArray(sections) || !sections.length) return null;
  return (
    <details className="rounded-lg border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">
        {t(lang, "stage.storyboard")}
      </summary>
      <ol className="mt-3 grid max-h-64 gap-3 overflow-y-auto pr-2 sm:grid-cols-2">
        {sections
          .filter(
            (section) =>
              section &&
              typeof section.title === "string" &&
              typeof section.start === "number",
          )
          .map((section) => (
            <li key={`${section.start}-${section.title}`}>
              <div className="flex gap-3 font-medium">
                <time className="font-mono tabular-nums">
                  {Math.floor(section.start / 60)}:
                  {String(Math.floor(section.start % 60)).padStart(2, "0")}
                </time>
                <span>{section.title}</span>
              </div>
              {Array.isArray(section.shots) && (
                <ul className="mt-1 space-y-1 pl-11 text-muted-foreground">
                  {section.shots
                    .filter(
                      (shot: unknown) =>
                        shot &&
                        typeof shot === "object" &&
                        "text" in shot &&
                        typeof shot.text === "string",
                    )
                    .map((shot: { start: number; text: string }) => (
                      <li
                        key={`${shot.start}-${shot.text}`}
                        className="truncate"
                        title={shot.text}
                      >
                        {shot.text}
                      </li>
                    ))}
                </ul>
              )}
            </li>
          ))}
      </ol>
    </details>
  );
}
export function ProjectWorkspace({
  version,
  takes,
  renders,
  publication,
  failedJob,
  thumbnailUrl,
  activeJob = false,
  isAdmin = false,
  quotaNotBefore,
  settings,
  publishPlanOpen = false,
}: {
  version: WorkspaceVersion;
  takes: Take[];
  renders: RenderPreview[];
  publication: PublicationView | null;
  failedJob?: { id: string; error: string | null; stage?: string };
  activeJob?: boolean;
  isAdmin?: boolean;
  quotaNotBefore?: string | null;
  thumbnailUrl?: string | null;
  // The project's song_settings: tells which engine made (or will make) the song.
  settings?: Record<string, unknown>;
  // A "Pubblica" plan of this video is open: it owns the privacy, the old control steps aside.
  publishPlanOpen?: boolean;
}) {
  const lang = useLocale();
  const local = useLocalCost(settings);
  const { pending, run } = useAction();
  const [reason, setReason] = useState("");
  const master = renders.find((r) => r.kind === "master");
  const visualizer = renders.find(
    (r) => r.kind === "visualizer" && r.aspect === "16:9" && r.previewUrl,
  );
  const gates = master?.qa_results.gates ?? [];
  const failed = gates.some((g) => !g.pass);
  const freeKieRetry =
    Boolean(version.kie_task_id) && version.kie_task_state !== "failed";
  const rendered = master?.qa_results.assets;
  const pack = rendered?.lyric_pack ?? version.lyric_pack;
  const sections = rendered?.storyboard_sections ?? version.storyboard_sections;
  const defaults = {
    ...publicationDefaults(
      pack?.title ?? "",
      pack?.lyrics ?? "",
      rendered?.lang ?? version.lang,
      sections,
      rendered?.mood ?? "",
    ),
    ...rendered?.metadata,
  };
  const lyricReason = useDesktopFeatureReason("timing", lang);
  const retryLyricJob =
    version.status === "failed" &&
    failedJob?.error === "desktop_feature:timing" &&
    (failedJob.stage === "draft_lyrics" || failedJob.stage === "generate_song");
  if (
    lyricReason &&
    ((resolveSongVideo(settings?.video) === "lyric" &&
      ["lyrics_review", "drafting", "song_queued", "takes_review"].includes(
        version.status,
      )) ||
      retryLyricJob)
  ) {
    const saveOutput = (video: "off" | "visualizer") =>
      run(async () => {
        const result = await setSongVideo({ versionId: version.id, video });
        if (!result.ok || !retryLyricJob) return result;
        return retryStage({ versionId: version.id, jobId: failedJob.id });
      });
    return (
      <section>
        <p>{lyricReason}</p>
        <Button disabled={pending} onClick={() => saveOutput("visualizer")}>
          {retryLyricJob
            ? lang === "it"
              ? "Usa Visualizer e riprova"
              : "Use Visualizer and retry"
            : lang === "it"
              ? "Usa Visualizer"
              : "Use Visualizer"}
        </Button>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => saveOutput("off")}
        >
          {retryLyricJob
            ? lang === "it"
              ? "Riprova con solo audio"
              : "Retry with audio only"
            : st(lang, "stage.audio_ready")}
        </Button>
      </section>
    );
  }
  if (version.status === "lyrics_review" && version.lyric_pack)
    return (
      <LyricEditor
        pack={version.lyric_pack}
        theme="vbp"
        local={local}
        onApprove={(pack) => approveLyrics({ versionId: version.id, pack })}
      />
    );
  if (version.status === "takes_review")
    return (
      <TakePicker
        takes={takes}
        local={local}
        onPick={(takeId) => pickTake({ versionId: version.id, takeId })}
        onGenerateAgain={() =>
          generateAgain({
            versionId: version.id,
            generation: version.generation_count,
          })
        }
      />
    );
  if (version.status === "video_review")
    return (
      <section className="space-y-4">
        <StoryboardSummary sections={sections} lang={lang} />
        {renders.map(
          (r) =>
            r.previewUrl && (
              // biome-ignore lint/a11y/useMediaCaption: lyric video contains the reviewed lyrics.
              <video
                key={r.id}
                controls
                className="w-full rounded-xl"
                src={r.previewUrl}
              />
            ),
        )}
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th>{t(lang, "qa.gate")}</th>
              <th>{t(lang, "qa.value")}</th>
              <th>{t(lang, "pipeline.title")}</th>
            </tr>
          </thead>
          <tbody>
            {gates.map((g) => (
              <tr key={g.name}>
                <td>
                  {[
                    "integrated_loudness",
                    "true_peak",
                    "crushed_words",
                    "duration",
                  ].includes(g.name)
                    ? t(lang, `qa.${g.name}` as "qa.duration")
                    : g.name}
                </td>
                <td>
                  {typeof g.value === "object"
                    ? JSON.stringify(g.value)
                    : g.value === "not measured"
                      ? t(lang, "qa.notMeasured")
                      : String(g.value ?? "")}
                </td>
                <td>{t(lang, g.pass ? "qa.pass" : "qa.fail")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {failed && (
          <label htmlFor="override-reason">
            {t(lang, "qa.override")}
            <Input
              id="override-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={
              pending ||
              activeJob ||
              !gates.length ||
              (failed && reason.trim().length < 3)
            }
            onClick={() =>
              run(() =>
                approveVideo({ versionId: version.id, overrideReason: reason }),
              )
            }
          >
            {t(lang, "action.approveVideo")}
          </Button>
          <Button
            variant="outline"
            disabled={pending || activeJob}
            onClick={() => run(() => rerenderVideo({ versionId: version.id }))}
          >
            {t(lang, "action.rerender")}
          </Button>
        </div>
      </section>
    );
  if (version.status === "failed")
    return (
      <section className="space-y-4">
        <h2>
          {t(lang, "status.failed")}
          {failedJob?.stage &&
            `: ${t(lang, `stage.${failedJob.stage as Stage}`)}`}
        </h2>
        {failedJob?.error && <ErrorDetails text={failedJob.error} />}
        {failedJob?.stage === "publish" ? (
          <PublishPanel
            renderId={master?.id}
            visualizerId={visualizer?.id}
            defaults={defaults}
            publication={publication}
            uploading={activeJob}
            quotaNotBefore={quotaNotBefore}
            isAdmin={isAdmin}
            retry={
              !activeJob && publication?.upload_state !== "uploading"
                ? () =>
                    retryStage({ versionId: version.id, jobId: failedJob.id })
                : undefined
            }
          />
        ) : version.kie_submit_state === "submitting" &&
          !version.kie_task_id ? (
          isAdmin && !activeJob ? (
            <SubmissionResolution
              kind="kie"
              resolve={(charged, taskId) =>
                resolveKieSubmission({
                  versionId: version.id,
                  charged,
                  ...(taskId ? { taskId } : {}),
                })
              }
            />
          ) : null
        ) : (
          <>
            {failedJob?.stage === "generate_song" && (
              <>
                {!freeKieRetry && (
                  <ConfirmDialog
                    disabled={pending}
                    trigger={
                      local
                        ? st(lang, "project.generateAgainLocal")
                        : t(lang, "action.generateAgain")
                    }
                    title={t(lang, "dialog.generation")}
                    onConfirm={() =>
                      run(() =>
                        generateAgain({
                          versionId: version.id,
                          generation: version.generation_count,
                        }),
                      )
                    }
                  >
                    {local
                      ? localCostSentence(lang, local)
                      : t(lang, "dialog.cost")}
                  </ConfirmDialog>
                )}
                {!freeKieRetry && (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      run(() => backToLyrics({ versionId: version.id }))
                    }
                  >
                    {t(lang, "action.backToLyrics")}
                  </Button>
                )}
              </>
            )}
            {(failedJob?.stage !== "generate_song" || freeKieRetry) && (
              <Button
                disabled={pending || !failedJob}
                onClick={() =>
                  failedJob &&
                  run(() =>
                    retryStage({ versionId: version.id, jobId: failedJob.id }),
                  )
                }
              >
                {t(
                  lang,
                  failedJob?.stage === "generate_song"
                    ? "action.retryKieFree"
                    : "action.retry",
                )}
              </Button>
            )}
          </>
        )}
      </section>
    );
  if (version.status === "song_queued") return <p>{t(lang, "panel.queued")}</p>;
  if (["approved", "publishing", "published"].includes(version.status))
    return (
      <>
        {version.status !== "publishing" && (
          <Button
            variant="outline"
            className="mb-4"
            disabled={pending || activeJob}
            onClick={() => run(() => rerenderVideo({ versionId: version.id }))}
          >
            {t(lang, "action.newRender")}
          </Button>
        )}
        <section className="mb-8 space-y-6">
          <StoryboardSummary sections={sections} lang={lang} />
          {(["master", "hook", "visualizer"] as const).map((kind) => {
            const preview = renders.find(
              (render) =>
                render.kind === kind &&
                (kind !== "visualizer" || render.aspect === "16:9"),
            )?.previewUrl;
            if (kind === "visualizer" && !preview) return null;
            const label =
              kind === "visualizer"
                ? t(lang, "stage.visualizer")
                : kind === "master"
                  ? t(lang, "media.master")
                  : t(lang, "media.hook");
            return (
              <figure key={kind} className="space-y-2">
                <figcaption className="text-sm font-medium">{label}</figcaption>
                {preview ? (
                  // biome-ignore lint/a11y/useMediaCaption: reviewed lyric video has embedded lyrics.
                  <video
                    controls
                    preload="metadata"
                    aria-label={label}
                    src={preview}
                    className={
                      kind === "master"
                        ? "aspect-video w-full rounded-lg bg-black"
                        : "max-h-96 w-full rounded-lg bg-black"
                    }
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t(lang, "media.unavailable")}
                  </p>
                )}
              </figure>
            );
          })}
          {thumbnailUrl && (
            <figure className="space-y-2">
              <figcaption className="text-sm font-medium">
                {t(lang, "media.thumbnail")}
              </figcaption>
              {/* The private signed URL must not go through a shared image optimizer cache. */}
              {/* biome-ignore lint/performance/noImgElement: private one-hour signed preview. */}
              <img
                src={thumbnailUrl}
                alt={t(lang, "media.thumbnail")}
                width={1280}
                height={720}
                loading="lazy"
                className="aspect-video w-full rounded-lg object-contain"
              />
            </figure>
          )}
        </section>
        <PublishPanel
          renderId={master?.id}
          visualizerId={visualizer?.id}
          defaults={defaults}
          publication={publication}
          uploading={activeJob}
          quotaNotBefore={quotaNotBefore}
          isAdmin={isAdmin}
          publishPlanOpen={publishPlanOpen}
        />
      </>
    );
  return <p className="text-muted-foreground">{t(lang, "panel.wait")}</p>;
}
export function PublishPanel({
  renderId,
  visualizerId,
  defaults,
  publication,
  uploading = false,
  isAdmin = false,
  retry,
  quotaNotBefore,
  publishPlanOpen = false,
}: {
  renderId?: string;
  visualizerId?: string;
  defaults: ReturnType<typeof publicationDefaults>;
  publication: PublicationView | null;
  uploading?: boolean;
  quotaNotBefore?: string | null;
  isAdmin?: boolean;
  retry?:
    | (() => Promise<import("@/lib/action-result").ActionResult>)
    | undefined;
  publishPlanOpen?: boolean;
}) {
  const lang = useLocale();
  const { pending, run } = useAction();
  const [publishAt, setPublishAt] = useState("");
  if (quotaNotBefore && Date.parse(quotaNotBefore) > Date.now())
    return (
      <p suppressHydrationWarning>
        {t(lang, "publish.quotaWait").replace(
          "{time}",
          new Date(quotaNotBefore).toLocaleString(lang),
        )}
      </p>
    );
  if (uploading) return <p>{t(lang, "publish.wait")}</p>;
  if (publication?.upload_state === "uploading")
    return isAdmin ? (
      <SubmissionResolution
        kind="upload"
        resolve={(uploaded, videoId) =>
          resolveUpload({
            publicationId: publication.id,
            uploaded,
            ...(videoId ? { videoId } : {}),
          })
        }
      />
    ) : (
      <p>{t(lang, "publish.wait")}</p>
    );
  if (retry)
    return (
      <Button disabled={pending || !isAdmin} onClick={() => run(retry)}>
        {t(lang, "action.retry")}
      </Button>
    );
  if (publication?.youtube_video_id)
    return (
      <section className="space-y-4">
        <p>
          {t(lang, "publish.video")}:{" "}
          {publication.metadata?.title ?? defaults.title}
        </p>
        <p>
          {t(lang, "publish.privacy")}:{" "}
          {t(lang, `visibility.${publication.privacy}`)}
        </p>
        <a
          className="block underline"
          href={`https://www.youtube.com/watch?v=${publication.youtube_video_id}`}
          target="_blank"
          rel="noreferrer"
        >
          {t(lang, "media.youtube")}
        </a>
        {publishPlanOpen ? (
          <p className="text-sm" data-testid="old-flow-plan-open">
            {pt(lang, "oldFlowPlanOpen")}
          </p>
        ) : (
          <>
            <label className="block" htmlFor="publish-at">
              {t(lang, "publish.at")}
              <Input
                id="publish-at"
                type="datetime-local"
                value={publishAt}
                onChange={(e) => setPublishAt(e.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {(["public", "unlisted", "scheduled", "private"] as const).map(
                (privacy) => (
                  <PublishConfirmDialog
                    key={privacy}
                    videoName={publication.metadata?.title ?? defaults.title}
                    privacy={privacy}
                    disabled={
                      privacy === "scheduled" &&
                      (!publishAt || Date.parse(publishAt) <= Date.now())
                    }
                    onConfirm={() =>
                      setPrivacy({
                        publicationId: publication.id,
                        privacy,
                        ...(privacy === "scheduled"
                          ? { publishAt: new Date(publishAt).toISOString() }
                          : {}),
                      })
                    }
                  />
                ),
              )}
            </div>
          </>
        )}
      </section>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const selectedRenderId = String(data.get("render") || renderId || "");
        if (selectedRenderId)
          run(() =>
            uploadPrivate({
              renderId: selectedRenderId,
              metadata: Object.fromEntries(
                ["title", "description", "tags", "chapters"].map((k) => [
                  k,
                  String(data.get(k)),
                ]),
              ),
            }),
          );
      }}
    >
      {visualizerId && (
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="mb-2 font-medium">
            {t(lang, "publish.video")}
          </legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="render" value={renderId} defaultChecked />
            {t(lang, "media.master")}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="render" value={visualizerId} />
            {t(lang, "stage.visualizer")}
          </label>
        </fieldset>
      )}
      {(["title", "description", "tags", "chapters"] as const).map((field) => (
        <label className="grid gap-2" key={field} htmlFor={`publish-${field}`}>
          {t(lang, `publish.${field}`)}
          {field === "title" || field === "tags" ? (
            <Input
              id={`publish-${field}`}
              name={field}
              defaultValue={defaults[field]}
              required={field === "title"}
            />
          ) : (
            <Textarea
              id={`publish-${field}`}
              name={field}
              defaultValue={defaults[field]}
            />
          )}
        </label>
      ))}
      <Button type="submit" disabled={pending || !renderId}>
        {t(lang, "action.uploadPrivate")}
      </Button>
    </form>
  );
}
