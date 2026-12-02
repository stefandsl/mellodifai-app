import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backupFolder, listRestorableBackups } from "../../lib/desktop.js";
import { backupNative } from "../../lib/native/backup.js";
import { journalPath } from "../../lib/native/journal.js";
import { nativeLayout } from "../../lib/native/layout.js";
import { readMigrations } from "../../lib/native/migrate.js";
import { nativeBackup } from "../../native-backup.js";
import { expectPrivateAcl } from "../private-acl.js";
import { fixture } from "./fixtures.js";

vi.mock("../../lib/windows-acl.js", () => ({
  secureWindowsOwnerOnly: vi.fn(),
}));

const files = readMigrations(
  fileURLToPath(new URL("../../../supabase/migrations", import.meta.url)),
);
const applied = files.map(({ version, sha256 }) => ({ version, sha256 }));
const ledgerDump = () =>
  [
    "COPY supabase_migrations.schema_migrations (version, name) FROM stdin;",
    ...applied.map((row) => `${row.version}\tm${row.version}`),
    "\\.",
    "COPY supabase_migrations.mdf_checksums (version, sha256) FROM stdin;",
    ...applied.map((row) => `${row.version}\t${row.sha256}`),
    "\\.",
    "",
  ].join("\n");

vi.mock("../../lib/native/lease.js", () => ({
  withStackLease: async (_env: string, _cmd: string, fn: () => unknown) => fn(),
  assertStackLease: () => {},
}));
vi.mock("../../lib/native/maintenance.js", () => ({
  maintenanceDatabase: async () => ({
    db: { dump: async () => ledgerDump() },
    stop: async () => {},
  }),
}));
vi.mock("../../lib/native/backup.js", async (original) => ({
  ...(await original<typeof import("../../lib/native/backup.js")>()),
  backupNative: vi.fn(async (_env: string, dir: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify({ format: 2 }));
    return dir;
  }),
  readBackup: vi.fn(),
  restoreNativeData: vi.fn(async () => {}),
}));
vi.mock("../../stack.js", () => ({
  runStack: vi.fn(async () => {}),
}));

let root: string;
beforeEach(() => {
  root = fixture();
  vi.stubEnv("MELLODIFAI_ROOT", root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("writes the restore safety backup with manifest.json into --safety-dir and lists it in the restore menu (Finding 6)", async () => {
  const backupsDir = join(root, "backups");
  const sourceBackup = backupFolder(
    backupsDir,
    new Date("2026-12-01T12:00:00.000Z"),
    "desktop",
  );
  mkdirSync(sourceBackup, { recursive: true });
  writeFileSync(
    join(sourceBackup, "manifest.json"),
    JSON.stringify({ format: 2 }),
  );
  const safetyDir = backupFolder(
    backupsDir,
    new Date("2026-12-01T15:00:00.000Z"),
    "before-restore",
  );

  await nativeBackup([
    "restore",
    "--env",
    "desktop",
    sourceBackup,
    "--safety-dir",
    safetyDir,
  ]);

  expectPrivateAcl(journalPath(nativeLayout("desktop")), true);
  expect(vi.mocked(backupNative)).toHaveBeenCalledWith(
    "desktop",
    safetyDir,
    undefined,
    expect.any(Function),
  );
  expect(existsSync(join(safetyDir, "manifest.json"))).toBe(true);
  expect(listRestorableBackups(backupsDir)).toEqual([
    "2026-12-01T15-00-00-000Z-before-restore",
    "2026-12-01T12-00-00-000Z-desktop",
  ]);
  // Safety backup stays in backupsDir, not hidden under nativeLayout.root.
  expect(existsSync(join(nativeLayout("desktop").root, "manifest.json"))).toBe(
    false,
  );
});

it("removes and never lists a safety backup folder that failed halfway before manifest.json (Finding 6)", async () => {
  const backupsDir = join(root, "backups");
  const sourceBackup = backupFolder(
    backupsDir,
    new Date("2026-12-01T12:00:00.000Z"),
    "desktop",
  );
  mkdirSync(sourceBackup, { recursive: true });
  writeFileSync(
    join(sourceBackup, "manifest.json"),
    JSON.stringify({ format: 2 }),
  );
  const partialSafetyDir = backupFolder(
    backupsDir,
    new Date("2026-12-01T16:00:00.000Z"),
    "before-restore",
  );

  vi.mocked(backupNative).mockImplementationOnce(async (_env, dir) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "db.dump"), "half-written");
    throw new Error("disk error mid-safety-backup");
  });

  await expect(
    nativeBackup([
      "restore",
      "--env",
      "desktop",
      sourceBackup,
      "--safety-dir",
      partialSafetyDir,
    ]),
  ).rejects.toThrow(/disk error mid-safety-backup/u);

  expect(existsSync(join(partialSafetyDir, "manifest.json"))).toBe(false);
  expect(existsSync(partialSafetyDir)).toBe(false);
  expect(listRestorableBackups(backupsDir)).toEqual([
    "2026-12-01T12-00-00-000Z-desktop",
  ]);
});
