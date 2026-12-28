import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { mediaTool } from "@mellodifai/shared/media-tools";

const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
const args = process.argv.slice(2);
// Only the desktop journey connects the app and its worker to the loopback Postiz fake.
for (const desktop of [true, false]) {
  const run = spawnSync(process.execPath, [cli, "test", ...args], {
    env: {
      ...process.env,
      MDF_DESKTOP: desktop ? "1" : "0",
      ...(desktop && { MDF_FFPROBE: mediaTool("ffprobe") }),
    },
    stdio: "inherit",
  });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exit(run.status ?? 1);
}
