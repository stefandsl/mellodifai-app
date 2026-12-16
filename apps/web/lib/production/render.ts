import { randomUUID } from "node:crypto";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  outputPaths,
  pendingMotion,
  readProgress,
  renderedFile,
  requestMotion,
} from "@mellodifai/shared/studio-files";
import {
  type MotionMode,
  type MotionStatus,
  motionRange,
  type Progress,
  renderIntent,
} from "@mellodifai/shared/studio-motion";
import { reviewOf } from "./model";
import { readCatalog, readWorkspace } from "./store";

export async function renderStatus(studio: string, id: string, owner: string) {
  if (!/^[a-f0-9]{64}$/u.test(id)) return;
  const { recipes } = await readCatalog(studio);
  const recipe = recipes?.[id];
  if (!recipe) return;
  const pending = await pendingMotion(studio);
  const active =
    pending?.owner === owner && pending.recipe === id ? pending : undefined;
  async function status(mode: MotionMode): Promise<Progress | null> {
    const stored = await readProgress(studio, id, mode, owner);
    const current: MotionStatus | undefined =
      active?.mode === mode && active.id !== stored?.request.id
        ? {
            request: active,
            state: "waiting",
            percent: 0,
            updated: active.created,
          }
        : stored;
    if (!current || !recipe) return null;
    const { first, frames } = motionRange(current.request, recipe.duration);
    const progress: Progress = {
      id: current.request.id,
      mode,
      percent: current.percent,
      state: current.state,
      updated: current.updated,
      from: first / 30,
      seconds: frames / 30,
    };
    if (current.state === "ready" && !(await renderedFile(studio, current)))
      progress.state = "failed";
    if (!active && ["waiting", "rendering"].includes(progress.state))
      progress.state = "failed";
    return progress;
  }
  const [preview, master] = await Promise.all([
    status("preview"),
    status("master"),
  ]);
  return { preview, master, busy: !!pending };
}

export async function queueRender(studio: string, owner: string, raw: unknown) {
  const parsed = renderIntent.safeParse(raw);
  if (!parsed.success) return "invalid";
  const intent = parsed.data;
  const { catalog, recipes } = await readCatalog(studio);
  const recipe = recipes?.[intent.recipe];
  if (!recipe || intent.from >= recipe.duration) return "invalid";
  const match = catalog.families
    .flatMap((f) => f.editions)
    .find((e) => e.recordings.some((r) => r.motion?.id === recipe.id));
  const take = match?.recordings.find((r) => r.motion?.id === recipe.id);
  if (!match || !take) return "invalid";
  if (intent.mode === "master") {
    const review = reviewOf(
      match,
      await readWorkspace(join(studio, "reviews", owner)),
    );
    if (
      review.fingerprint !== match.fingerprint ||
      !review.approved ||
      review.approved !== take.id ||
      review.notes.some((n) => !n.done)
    )
      return "review";
    const old = await readProgress(studio, recipe.id, "master", owner);
    if (old && (await renderedFile(studio, old))) return "ready";
  }
  const accepted = await requestMotion(studio, {
    ...intent,
    owner,
    id: randomUUID(),
    created: Date.now(),
  });
  return accepted ? "waiting" : "busy";
}

export async function cancelRender(studio: string, owner: string, id: string) {
  const pending = await pendingMotion(studio);
  if (!pending || pending.owner !== owner || pending.id !== id) return false;
  const { cancel } = outputPaths(studio, pending);
  if (!(await stat(cancel).catch(() => null)))
    await writeFile(cancel, "", { flag: "wx", mode: 0o600 });
  return true;
}
