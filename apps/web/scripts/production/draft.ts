import { isAbsolute, join } from "node:path";
import { localFile, readJson } from "./media";
import { timedLines } from "./parse";
import { writeDraft } from "./story";

async function main() {
  const home = process.env.MELLODIFAI_ROOT;
  const source = process.argv[2];
  const duration = Number(process.argv[3]);
  if (
    !home ||
    !isAbsolute(home) ||
    !source ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 3600
  )
    throw Error(
      "Set MELLODIFAI_ROOT, then supply a word timing JSON file and recording length in seconds.",
    );
  const raw = await readJson((await localFile(source)).path);
  const { scenes, folder } = await writeDraft(
    join(home, "studio"),
    raw,
    timedLines(raw, duration),
    duration,
  );
  console.info("Local scene draft", { folder, scenes: scenes.length });
}
main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "Failed to draft scenes",
  );
  process.exitCode = 1;
});
