import { mkdir } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { buildCatalog } from "./catalog";
import { readJson, saveJson } from "./media";

async function main() {
  const home = process.env.MELLODIFAI_ROOT;
  const path = process.argv[2];
  if (!home || !isAbsolute(home) || !path)
    throw new Error("Set MELLODIFAI_ROOT and pass a manifest path");
  const root = join(home, "studio");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const data = await buildCatalog(await readJson(path), root);
  await saveJson(join(root, "catalog.json"), data);
  const versions = data.catalog.families.flatMap((f) => f.editions);
  const recordings = versions.flatMap((v) => v.recordings);
  console.info("Studio catalog updated", {
    families: data.catalog.families.length,
    editions: versions.length,
    recordings: recordings.length,
    assets: Object.keys(data.index).length,
    lines: recordings.flatMap((r) => r.lines).length,
    questions: versions.flatMap((v) => v.questions).length,
    samples: versions
      .flatMap((v) => v.samples ?? [])
      .reduce((n, s) => n + s.urls.length, 0),
    results: data.catalog.results.length,
  });
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Import failed");
  if (error instanceof Error && error.cause instanceof Error)
    console.error(error.cause.message);
  process.exitCode = 1;
});
