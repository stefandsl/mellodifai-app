// Server-only file protocol for one desktop render. A PC can have at most one
// outstanding request. All filenames derive from validated identifiers.
import { randomUUID } from "node:crypto";
import {
  link,
  mkdir,
  readFile,
  realpath,
  rename,
  stat,
  statfs,
  unlink,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, parse, resolve } from "node:path";
import {
  type MotionMode,
  type MotionRequest,
  type MotionStatus,
  motionRequest,
  motionStatus,
  renderBudget,
} from "@mellodifai/shared/studio-motion";

export function renderPaths(studio: string) {
  const dir = join(studio, "renders");
  return {
    dir,
    request: join(dir, "request.json"),
    lock: join(dir, "running.json"),
  };
}
// This setting belongs to the desktop process. Browser requests never contain
// a path. Keep status and cancellation files in the original data directory.
export function masterDirectory(value = process.env.MELLODIFAI_STUDIO_MASTERS) {
  if (!value) return undefined;
  const dir = resolve(value);
  if (!isAbsolute(value) || /^[/\\]{2}/u.test(value) || dir === parse(dir).root)
    throw Error("A local output folder is required");
  return dir;
}

export async function renderSpace(
  studio: string,
  output: string,
  mode: MotionMode,
  seconds: number,
) {
  const [home, folder] = await Promise.all([
    realpath(studio),
    realpath(output),
  ]);
  const drive = (path: string) => parse(path).root.toLowerCase();
  const same =
    process.platform === "win32"
      ? drive(home) === drive(folder)
      : (await stat(home)).dev === (await stat(folder)).dev;
  const bytes = async (path: string) => {
    const info = await statfs(path);
    return info.bavail * info.bsize;
  };
  return renderBudget(
    mode,
    seconds,
    await bytes(home),
    same ? undefined : await bytes(folder),
  );
}

export function motionFiles(studio: string, request: MotionRequest) {
  const verified = motionRequest.parse(request);
  const { dir } = renderPaths(studio);
  const target = join(dir, verified.recipe);
  return {
    target,
    status: join(target, `${verified.mode}.json`),
    cancel: join(dir, `cancel-${verified.id}`),
  };
}
export function outputPaths(studio: string, request: MotionRequest) {
  const local = motionFiles(studio, request);
  const external = request.mode === "master" ? masterDirectory() : undefined;
  const mediaDir = external ? join(external, request.recipe) : local.target;
  return { ...local, mediaDir, video: join(mediaDir, `${request.id}.mp4`) };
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
  const { target, status: path } = motionFiles(studio, data.request);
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
