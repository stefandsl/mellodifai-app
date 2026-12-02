import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ENV_TABLE, type StackEnv } from "./lib/envs.js";
import {
  backupNative,
  readBackup,
  refreshSchemaRollback,
  restoreNativeData,
} from "./lib/native/backup.js";
import { safeFailure } from "./lib/native/diagnostics.js";
import {
  assertNoMaintenance,
  clearJournal,
  preparing,
  readJournal,
  saveJournal,
} from "./lib/native/journal.js";
import { nativeLayout, resolveRuntime } from "./lib/native/layout.js";
import { withStackLease } from "./lib/native/lease.js";
import { maintenanceDatabase } from "./lib/native/maintenance.js";
import { writePrivate } from "./lib/private-file.js";
import { runStack } from "./stack.js";

export async function nativeBackup(
  args: string[],
  checkpoint: (step: string) => Promise<void> = async () => {},
) {
  const positional: string[] = [];
  let safetyDir: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--safety-dir") {
      const next = args[i + 1];
      if (!next || next.startsWith("--") || safetyDir !== undefined)
        throw new Error(
          "Usage: native-backup.ts <backup|restore|recover-import> --env <env> <directory> [--safety-dir <directory>] [--confirm-production]",
        );
      safetyDir = next;
      i += 1;
      continue;
    }
    positional.push(args[i] as string);
  }
  const [action, flag, target, path, confirm] = positional;
  if (
    !action ||
    !["backup", "restore", "recover-import"].includes(action) ||
    flag !== "--env" ||
    !target ||
    !Object.hasOwn(ENV_TABLE, target) ||
    !path ||
    positional.length > 5 ||
    (confirm && confirm !== "--confirm-production") ||
    (safetyDir !== undefined && action !== "restore")
  )
    throw new Error(
      "Usage: native-backup.ts <backup|restore|recover-import> --env <env> <directory> [--safety-dir <directory>] [--confirm-production]",
    );
  const env = target as StackEnv;
  if (resolveRuntime(undefined) !== "native")
    throw new Error("Native backup requires native runtime");
  if (
    env === "prod" &&
    action !== "backup" &&
    confirm !== "--confirm-production"
  )
    throw new Error("Production restore requires --confirm-production");
  const layout = nativeLayout(env);
  return withStackLease(env, action, async () => {
    let maintenance:
      | Awaited<ReturnType<typeof maintenanceDatabase>>
      | undefined;
    let before: string | undefined;
    try {
      if (action !== "recover-import") assertNoMaintenance(layout);
      if (action === "restore") readBackup(path, env);
      let recoveryPhase: string | undefined;
      // Old format-1 bundles (no source identity) are accepted only here: the
      // exact backup a legacy import journal names, recovered by recover-import.
      let allowLegacy = false;
      if (action === "recover-import") {
        const current = readJournal(layout);
        const journal =
          current ??
          JSON.parse(
            readFileSync(join(layout.root, "import-journal.json"), "utf8"),
          );
        if (
          resolve(journal.backup) !== resolve(path) ||
          !["preparing", "applying", "prepared"].includes(journal.phase)
        )
          throw new Error("Backup does not match interrupted import journal");
        recoveryPhase = journal.phase;
        allowLegacy = current === undefined;
        if (recoveryPhase !== "preparing")
          readBackup(path, env, { allowLegacy });
      }
      if (action === "restore") {
        before = safetyDir
          ? resolve(safetyDir)
          : join(layout.root, `before-restore-${Date.now()}`);
        mkdirSync(dirname(before), { recursive: true });
      }
      maintenance = await maintenanceDatabase(env);
      if (action === "backup")
        await backupNative(env, path, undefined, checkpoint);
      else {
        if (action === "restore") {
          const safety = before as string;
          // A failure before any data change leaves no journal behind.
          await preparing(
            layout,
            { format: 1, operation: "restore", backup: safety },
            () => backupNative(env, safety, undefined, checkpoint),
          );
          await saveJournal(layout, {
            format: 1,
            operation: "restore",
            phase: "applying",
            backup: before as string,
          });
        }
        if (recoveryPhase !== "preparing")
          await restoreNativeData(env, path, checkpoint, { allowLegacy });
        // The data a deploy-recorded rollback was bound to has been replaced.
        await refreshSchemaRollback(env, await maintenance.db.dump());
        if (action === "recover-import")
          await writePrivate(
            join(layout.root, "import-journal.json"),
            JSON.stringify({ phase: "rolled-back", backup: path }),
          );
        clearJournal(layout);
      }
      await maintenance.stop();
      maintenance = undefined;
      // Recover leaves the exact pre-import database stopped, without startup seed changes.
      if (action !== "recover-import")
        await runStack("start", env, { runtime: "native" });
      console.log(
        `Native ${action} verified: ${path}. Application writers remain stopped.`,
      );
    } catch (error) {
      if (before && existsSync(join(before, "manifest.json"))) {
        if (maintenance) await maintenance.stop();
        maintenance = await maintenanceDatabase(env);
        await restoreNativeData(env, before);
        clearJournal(layout);
        console.error(
          "Restore failed; previous data restored and stack left stopped.",
        );
      } else if (before && existsSync(before)) {
        // Safety copy failed halfway before manifest.json: never leave a half-written backup entry.
        rmSync(before, { recursive: true, force: true });
      }
      throw error;
    } finally {
      if (maintenance) await maintenance.stop();
    }
  });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  nativeBackup(process.argv.slice(2)).catch((error: unknown) => {
    console.error(
      "Native backup/restore failed; verify backup integrity and maintenance prerequisites. Private output withheld.",
    );
    console.error(safeFailure(error));
    process.exitCode = 1;
  });
