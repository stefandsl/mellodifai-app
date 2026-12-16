import { randomUUID } from "node:crypto";
import {
  link,
  mkdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  motionFiles,
  outputPaths,
  pendingMotion,
  readOptional,
  renderPaths,
  writeProgress,
} from "@mellodifai/shared/studio-files";
import {
  type MotionRequest,
  type MotionStatus,
  motionRecipe,
} from "@mellodifai/shared/studio-motion";
import { z } from "zod";
import { renderMotion, StorageLow } from "./render.js";

const lockSchema = z.object({
  pid: z.number().int().positive(),
  request: z.string().uuid(),
});
async function releaseLock(lock: string, owner: z.infer<typeof lockSchema>) {
  const current = lockSchema.safeParse(
    await readOptional(lock).catch(() => null),
  );
  if (
    current.success &&
    current.data.pid === owner.pid &&
    current.data.request === owner.request
  )
    await unlink(lock).catch(() => {});
}
async function lockJob(studio: string, request: MotionRequest) {
  const { lock } = renderPaths(studio);
  try {
    await writeFile(
      lock,
      JSON.stringify({ pid: process.pid, request: request.id }),
      { flag: "wx", mode: 0o600 },
    );
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const previous = lockSchema.safeParse(
      await readOptional(lock).catch(() => null),
    );
    if (!previous.success) return false;
    try {
      process.kill(previous.data.pid, 0);
    } catch (e) {
      // A previous desktop worker can stop between releasing the request
      // and releasing the lock. Check its PID and request ID a second time.
      if ((e as NodeJS.ErrnoException).code === "ESRCH")
        await releaseLock(lock, previous.data);
    }
    return false;
  }
}

// The normal application queue always gets first refusal. This one local request
// can only be made by the signed-in desktop owner, for a pinned, offline template.
export function studioStage(
  owner: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  render = renderMotion,
) {
  const home = env.MELLODIFAI_ROOT;
  if (
    !home ||
    !isAbsolute(home) ||
    !owner ||
    env.MDF_DESKTOP !== "1" ||
    env.WORKER_FAKE === "1"
  )
    return undefined;
  const studio = join(home, "studio");
  return async (shutdown: AbortSignal) => {
    if (shutdown.aborted) return false;
    const request = await pendingMotion(studio);
    if (
      !request ||
      request.owner !== owner ||
      !(await lockJob(studio, request))
    )
      return false;
    const paths = renderPaths(studio);
    const { cancel } = motionFiles(studio, request);
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, shutdown]);
    const checkCancelled = async () => {
      if (await stat(cancel).catch(() => null)) controller.abort();
    };
    const cancelTimer = setInterval(() => {
      void checkCancelled();
    }, 1000);
    let progress = 0;
    // Never pass a final pathname to the encoder. On failure or cancellation
    // we only clean up our private partial file, even before the first frame.
    let temporary: string | undefined;
    const update = async (
      state: MotionStatus["state"],
      file?: { size: number; modified: number },
    ) => {
      await writeProgress(studio, {
        request,
        state,
        updated: Date.now(),
        percent: progress,
        ...file,
      });
    };
    try {
      if ((await pendingMotion(studio))?.id !== request.id) return false;
      await checkCancelled();
      signal.throwIfAborted();
      if (Date.now() - request.created > 2 * 60 * 60 * 1000) {
        await update("cancelled");
        return true;
      }
      const data = JSON.parse(
        await readFile(join(studio, "catalog.json"), "utf8"),
      );
      const parsed = motionRecipe.safeParse(data.recipes?.[request.recipe]);
      if (!parsed.success || parsed.data.id !== request.recipe) {
        await update("changed");
        return true;
      }
      const { mediaDir, video } = outputPaths(studio, request);
      await mkdir(mediaDir, { recursive: true, mode: 0o700 });
      temporary = join(mediaDir, `partial-${randomUUID()}.mp4`);
      if (await stat(video).catch(() => false)) {
        await update("failed");
        return true;
      }
      await update("rendering");
      await render(
        parsed.data,
        request,
        temporary,
        signal,
        async (percent) => {
          progress = percent;
          await update("rendering");
        },
        studio,
      );
      signal.throwIfAborted();
      await link(temporary, video);
      const info = await stat(video);
      progress = 100;
      await update("ready", { size: info.size, modified: info.mtimeMs });
      return true;
    } catch (error) {
      await update(
        signal.aborted
          ? "cancelled"
          : error instanceof StorageLow
            ? "space"
            : "failed",
      );
      return true;
    } finally {
      clearInterval(cancelTimer);
      // A previous successful render is never overwritten or removed.
      if (temporary) await unlink(temporary).catch(() => {});
      if (
        (await pendingMotion(studio).catch(() => undefined))?.id === request.id
      ) {
        await unlink(cancel).catch(() => {});
        await unlink(paths.request).catch(() => {});
      }
      await releaseLock(paths.lock, { pid: process.pid, request: request.id });
    }
  };
}
