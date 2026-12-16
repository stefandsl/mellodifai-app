// Server-only file protocol for one desktop render. A PC can have at most one
// outstanding request. All filenames derive from validated identifiers.
import { randomUUID } from "node:crypto";
import {
  link,
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  type MotionMode,
  type MotionRequest,
  type MotionStatus,
  motionRequest,
  motionStatus,
} from "@mellodifai/shared/studio-motion";

export function renderPaths(studio: string) {
  const dir = join(studio, "renders");
  return {
    dir,
    request: join(dir, "request.json"),
    lock: join(dir, "running.json"),
  };
}
export function outputPaths(studio: string, request: MotionRequest) {
  const verified = motionRequest.parse(request);
  const { dir } = renderPaths(studio);
  const target = join(dir, verified.recipe);
  return {
    target,
    status: join(target, `${verified.mode}.json`),
    video: join(target, `${verified.id}.mp4`),
    cancel: join(dir, `cancel-${verified.id}`),
  };
}
export async function readOptional(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

export async function pendingMotion(studio: string) {
  const data = await readOptional(renderPaths(studio).request);
  return data === undefined ? undefined : motionRequest.parse(data);
}

export async function requestMotion(studio: string, raw: MotionRequest) {
  const job = motionRequest.parse(raw);
  const { dir, request } = renderPaths(studio);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `${randomUUID()}.tmp`);
  await writeFile(temp, JSON.stringify(job), {
    mode: 0o600,
    flag: "wx",
    flush: true,
  });
  try {
    await link(temp, request);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function readProgress(
  studio: string,
  recipe: string,
  mode: MotionMode,
  owner: string,
): Promise<MotionStatus | undefined> {
  if (
    !/^[a-f0-9]{64}$/u.test(recipe) ||
    (mode !== "preview" && mode !== "master")
  )
    return;
  const path = join(renderPaths(studio).dir, recipe, `${mode}.json`);
  const data = await readOptional(path);
  if (!data) return;
  const status = motionStatus.parse(data);
  if (
    status.request.owner !== owner ||
    status.request.recipe !== recipe ||
    status.request.mode !== mode
  )
    return;
  return status;
}

export async function writeProgress(studio: string, status: MotionStatus) {
  const data = motionStatus.parse(status);
  const { target, status: path } = outputPaths(studio, data.request);
  await mkdir(target, { recursive: true, mode: 0o700 });
  const temp = join(target, `${randomUUID()}.tmp`);
  await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
  await rename(temp, path);
}

export async function renderedFile(studio: string, status: MotionStatus) {
  if (status.state !== "ready") return;
  const { video } = outputPaths(studio, status.request);
  const info = await stat(video).catch(() => null);
  if (
    !info?.isFile() ||
    info.size !== status.size ||
    info.mtimeMs !== status.modified
  )
    return;
  return { path: video, size: info.size, modified: info.mtimeMs };
}
