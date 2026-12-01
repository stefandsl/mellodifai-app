import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { NativeDiagnosticError } from "../../lib/native/diagnostics.js";
import type { NativeLayout } from "../../lib/native/layout.js";
import { firstBootState, witness } from "../../lib/native/postgres.js";
import { supervisorFailure } from "../../lib/native/supervisor.js";

function layout(): NativeLayout {
  const root = mkdtempSync(join(tmpdir(), "first-boot-"));
  return { root, pgdata: join(root, "pgdata") } as NativeLayout;
}

it("starts first boot again when an earlier one stopped before creating any data", () => {
  const l = layout();
  writeFileSync(witness(l).pending, "2026-12-01T14:06:00Z");
  expect(firstBootState(l)).toBe("new");
  expect(existsSync(witness(l).pending)).toBe(false);
});

it("starts first boot again when the data folder exists but is empty", () => {
  const l = layout();
  mkdirSync(l.pgdata);
  writeFileSync(witness(l).pending, "2026-12-01T14:06:00Z");
  expect(firstBootState(l)).toBe("new");
});

it("still refuses an unfinished first boot that left data behind", () => {
  const l = layout();
  mkdirSync(l.pgdata);
  writeFileSync(join(l.pgdata, "PG_VERSION"), "17");
  writeFileSync(witness(l).pending, "2026-12-01T14:06:00Z");
  expect(() => firstBootState(l)).toThrow(/did not finish/);
  expect(existsSync(witness(l).pending)).toBe(true);
});

it("refuses to start over when first boot finished once but the data folder is gone", () => {
  const l = layout();
  writeFileSync(witness(l).pending, "2026-12-01T14:06:00Z");
  writeFileSync(witness(l).done, "2026-12-01T14:07:00Z");
  expect(() => firstBootState(l)).toThrow(
    /missing although first boot completed/,
  );
  expect(existsSync(witness(l).pending)).toBe(true);
  expect(existsSync(witness(l).done)).toBe(true);
});

it("keeps the exit code and stderr of a diagnostic failure", () => {
  const message =
    "PostgreSQL initdb failed (0xC0000135): could not find postgres password file";
  expect(supervisorFailure(new NativeDiagnosticError(message))).toBe(message);
});

it("still reduces other failures that mention credentials", () => {
  expect(supervisorFailure(new Error("password authentication failed"))).toBe(
    "configuration or database error",
  );
  expect(supervisorFailure(new Error("port 46322 is busy"))).toBe(
    "port 46322 is busy",
  );
});
