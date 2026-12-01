import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { folderProblem, realFolder } from "../src/folder.mjs";

const base = mkdtempSync(join(tmpdir(), "mdf-folder-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const prod = join(base, "Prod");
mkdirSync(join(prod, "stacks", "prod"), { recursive: true });
const options = { productionRoots: [prod.toUpperCase()] };

describe("install folder", () => {
  it("refuses the production root in any letter case", () => {
    expect(folderProblem(prod.toLowerCase(), options)).toMatch(/produzione/);
    expect(folderProblem(join(base, "PROD"), options)).toMatch(/produzione/);
    // A folder that holds the production root is just as bad.
    expect(folderProblem(base, options)).toMatch(/produzione/);
    // And so is any folder inside it, existing or new, in any letter case.
    expect(folderProblem(join(prod, "stacks"), options)).toMatch(/produzione/);
    expect(
      folderProblem(join(prod.toLowerCase(), "new", "MellodifAI-App"), options),
    ).toMatch(/produzione/);
  });

  it.skipIf(process.platform !== "win32")(
    "refuses the production root reached through a junction",
    () => {
      const link = join(base, "looks-new");
      symlinkSync(prod, link, "junction");
      expect(realFolder(link).toLowerCase()).toBe(prod.toLowerCase());
      expect(folderProblem(link, options)).toMatch(/produzione/);
      expect(folderProblem(join(link, "..", "looks-new"), options)).toMatch(
        /produzione/,
      );
    },
  );

  it("refuses a folder with other files, takes an empty, new or own one", () => {
    const busy = join(base, "busy");
    mkdirSync(busy);
    writeFileSync(join(busy, "notes.txt"), "x");
    expect(folderProblem(busy, options)).toMatch(/altri file/);
    const empty = join(base, "empty");
    mkdirSync(empty);
    expect(folderProblem(empty, options)).toBeNull();
    expect(
      folderProblem(join(base, "new", "MellodifAI-App"), options),
    ).toBeNull();
    // An earlier install, or the data its uninstall kept, is this app's own folder.
    const own = join(base, "own");
    mkdirSync(join(own, "data", "config"), { recursive: true });
    writeFileSync(join(own, "data", "config", "owner.json"), "{}");
    expect(folderProblem(own, options)).toBeNull();
  });

  it("credits measured app and data bytes on update and keeps the reserve", () => {
    const dir = join(base, "installed");
    mkdirSync(join(dir, "data/config"), { recursive: true });
    mkdirSync(join(dir, "app"));
    writeFileSync(join(dir, "data/config/owner.json"), "12");
    writeFileSync(join(dir, "app/file"), "1234");
    const budget = { ...options, requiredBytes: 16, reserveBytes: 8 };
    expect(folderProblem(dir, { ...budget, free: () => 10 })).toBeNull();
    expect(folderProblem(dir, { ...budget, free: () => 9 })).toMatch(/GB/);
    writeFileSync(join(dir, "data/large"), "123456789");
    expect(folderProblem(dir, { ...budget, free: () => 7 })).toMatch(/GB/);
  });

  it("accepts the system drive and refuses a drive root", () => {
    const free = vi.fn(() => 1);
    expect(
      folderProblem("C:\\T46-uncreated", {
        ...options,
        requiredBytes: 1,
        free,
      }),
    ).toBeNull();
    expect(free).toHaveBeenCalledWith("C:\\");
    expect(folderProblem(`${base.slice(0, 2)}\\`, options)).toMatch(/radice/);
  });
});
