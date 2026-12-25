import { randomUUID } from "node:crypto";
import {
  link,
  mkdir,
  readdir,
  readFile,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type { MediaIndex } from "./media";
import {
  type Catalog,
  emptyWorkspace,
  type Workspace,
  workspaceSchema,
} from "./model";

export type PrivateCatalog = {
  catalog: Catalog;
  index: MediaIndex;
  recipes?: Record<
    string,
    import("@mellodifai/shared/studio-motion").MotionRecipe
  >;
};

const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException)?.code === "ENOENT";
export const emptyCatalog = (): Catalog => ({
  schema: 1,
  generatedAt: "",
  families: [],
  results: [],
});
let last: { path: string; file: string; data: PrivateCatalog } | undefined;

export async function readCatalog(root: string): Promise<PrivateCatalog> {
  const path = join(root, "catalog.json");
  const info = await stat(path).catch((e) => {
    if (missing(e)) return null;
    throw e;
  });
  if (!info) return { catalog: emptyCatalog(), index: {} };
  const file = `${info.ino}-${info.mtimeMs}-${info.size}`;
  if (last?.path === path && last.file === file) return last.data;
  const data = JSON.parse(await readFile(path, "utf8")) as PrivateCatalog;
  if (
    data.catalog?.schema !== 1 ||
    !Array.isArray(data.catalog.families) ||
    !data.index
  )
    throw new Error("Invalid local catalog");
  last = { path, file, data };
  return data;
}

const revisionName = (revision: number) =>
  `${String(revision).padStart(12, "0")}.json`;
export async function readWorkspace(dir: string): Promise<Workspace> {
  const files = await readdir(dir).catch((e) => {
    if (missing(e)) return [];
    throw e;
  });
  const name = files
    .filter((f) => /^\d{12}\.json$/u.test(f))
    .sort()
    .at(-1);
  if (!name) return emptyWorkspace();
  const data = workspaceSchema.parse(
    JSON.parse(await readFile(join(dir, name), "utf8")),
  );
  if (name !== revisionName(data.revision))
    throw new Error("Invalid studio revision");
  return data;
}

// Publishing an immutable revision via link is atomic and exclusive, including on NTFS.
// Two browser tabs can never both commit the same next revision. Ignore interrupted writes.
export async function commitWorkspace(dir: string, next: Workspace) {
  const revision = workspaceSchema.parse(next);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, revisionName(revision.revision));
  const temp = join(dir, `${randomUUID()}.tmp`);
  await writeFile(temp, JSON.stringify(revision), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  try {
    await link(temp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") return false;
    throw error;
  } finally {
    await unlink(temp).catch(() => {});
  }
}
