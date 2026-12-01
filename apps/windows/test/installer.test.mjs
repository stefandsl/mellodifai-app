import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { folderProblem } from "../src/folder.mjs";
import { decodePng, resize } from "../src/icon.mjs";
import { wizardBitmap } from "../src/wizard.mjs";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const nsi = source("../installer.nsi");

it("checks measured space on the selected volume before copying", () => {
  expect(
    folderProblem("C:\\T46-fresh", { requiredBytes: 1024 ** 3, free: () => 0 }),
  ).toMatch(/C:.*\d.*GB/);
  expect(
    folderProblem("C:\\T46-fresh", {
      requiredBytes: 1024 ** 3,
      free: () => 100 * 1024 ** 3,
    }),
  ).toBeNull();
  const budget = JSON.parse(
    source("../../../ops/lib/native/desktop-space.json"),
  );
  expect(budget.installedKiB).toBe(Math.ceil(5154428352 / 1024));
  expect(budget.preparationKiB).toBeLessThan(budget.installedKiB);
  expect(nsi).toMatch(/^\s*AddSize \$\{ADDITIONAL_KIB\}/m);
  expect(nsi).not.toMatch(/disco diverso da C:|disco di sistema/);
});

it("ships branded welcome and finish artwork", () => {
  expect(nsi).toMatch(/!define MUI_WELCOMEFINISHPAGE_BITMAP/);
  expect(source("../src/build.mjs")).toMatch(/wizardBitmap/);
  const png = readFileSync(new URL("../../web/app/icon.png", import.meta.url));
  const bmp = wizardBitmap(png);
  expect(bmp.toString("ascii", 0, 2)).toBe("BM");
  expect([
    bmp.readUInt32LE(18),
    bmp.readUInt32LE(22),
    bmp.readUInt16LE(28),
  ]).toEqual([164, 314, 24]);
  const mark = resize(decodePng(png), 96);
  // An opaque logo pixel survives alpha composition into bottom-up BGR.
  const alpha = mark.pixels.findIndex(
    (value, i) => i % 4 === 3 && value === 255,
  );
  expect(alpha).toBeGreaterThan(0);
  const pixel = Math.floor(alpha / 4);
  const offset =
    54 + ((313 - (109 + Math.floor(pixel / 96))) * 164 + 34 + (pixel % 96)) * 3;
  expect([...bmp.subarray(offset, offset + 3)].reverse()).toEqual([
    ...mark.pixels.subarray(alpha - 3, alpha),
  ]);
});

it("fits component names, avoids repeated header copy, and populates descriptions on entry", () => {
  expect(nsi).toMatch(/^!define MUI_COMPONENTSPAGE_TEXT_TOP "/m);
  expect(nsi).toMatch(/^!define MUI_COMPONENTSPAGE_TEXT_COMPLIST "/m);
  expect(nsi).toMatch(/MUI_COMPONENTSPAGE_TEXT_DESCRIPTION_INFO/);
  expect(nsi).toMatch(/MUI_PAGE_CUSTOMFUNCTION_SHOW ComponentsShow/);
  expect(nsi).toMatch(
    /Function ComponentsShow[\s\S]*?EnableWindow \$mui\.ComponentsPage\.DescriptionText 1[\s\S]*?SendMessage \$mui\.ComponentsPage\.DescriptionText \$\{WM_SETTEXT\}/,
  );
  for (const [, label, id] of nsi.matchAll(/^Section "([^"]+)" (Sec\w+)/gm)) {
    expect(label.length).toBeLessThanOrEqual(18);
    expect(nsi).toContain(`MUI_DESCRIPTION_TEXT \${${id}}`);
  }
});

it("shows a busy state on the directory page while checking the folder", () => {
  const match = /Function DirectoryLeave([\s\S]*?)FunctionEnd/.exec(nsi);
  expect(match).not.toBeNull();
  const body = match[1];
  expect(body).toContain("user32::LoadCursor(p 0, p 32514)");
  expect(body).toContain("user32::SetCursor");
  expect(body).toContain("Controllo la cartella e lo spazio disponibile");
  expect(body).toMatch(
    /ShowWindow \$mui\.DirectoryPage\.SpaceAvailable \$\{SW_SHOW\}/,
  );
  expect(body).toMatch(
    /Call CheckFolder[\s\S]*?ShowWindow \$mui\.DirectoryPage\.SpaceAvailable \$\{SW_HIDE\}/,
  );
  expect(body).toMatch(
    /EnableWindow \$2 0[\s\S]*?Call CheckFolder[\s\S]*?EnableWindow \$2 1/,
  );
});

it("states the measured first-setup duration range (5-35 minuti) everywhere", () => {
  const desktopLib = source("../../../ops/lib/desktop.ts");
  expect(nsi).toMatch(/MUI_WELCOMEPAGE_TEXT.*5-35 minuti/);
  expect(nsi).toMatch(/DetailPrint.*5-35 minuti/);
  expect(desktopLib).toContain("5-35 minuti");
  expect(nsi).not.toContain("10-30 minuti");
  expect(desktopLib).not.toContain("10-30 minuti");
});

it("asks about uninstall data with Italian choices and keeps data by default", () => {
  expect(nsi).toContain("UninstPage custom un.DataPage un.DataLeave");
  expect(nsi).not.toContain("MB_YESNO");
  const init = /Function un\.onInit([\s\S]*?)FunctionEnd/.exec(nsi)?.[1] ?? "";
  expect(init).toContain('StrCpy $RemoveData "0"');
  expect(init).toContain('"/REMOVEDATA"');
  const page =
    /Function un\.DataPage([\s\S]*?)FunctionEnd/.exec(nsi)?.[1] ?? "";
  expect(page).toContain("Mantieni i dati");
  expect(page).toContain("Elimina anche");
  expect(page).toMatch(/\$\{NSD_Check\} \$KeepDataRadio/);
  expect(page).not.toMatch(/\$\{NSD_Check\} \$DeleteDataRadio/);
});

it("uses Italian guillemets around names and no straight quotes or em dashes in user text", () => {
  expect(nsi).toMatch(/MUI_FINISHPAGE_TEXT.*«Ferma MellodifAI»/);
  // Extract double-quoted user-facing literals from MUI defines, DetailPrint, MessageBox, NSD calls.
  const userStrings = [
    ...nsi.matchAll(
      /^(?:!define MUI_\w+|(?:\s*)(?:DetailPrint|MessageBox\s+[^\s]+|\$\{NSD_Create\w+\}[^\n"]*|!insertmacro MUI_HEADER_TEXT|!insertmacro MUI_DESCRIPTION_TEXT\s+\S+))\s+"([^"]+)"/gm,
    ),
  ].map((m) => m[1]);
  expect(userStrings.length).toBeGreaterThan(8);
  for (const str of userStrings) {
    // Reject straight single quotes wrapping a word or phrase (Italian elisions like l'icona are allowed).
    expect(str, `Straight-quoted name in: ${str}`).not.toMatch(
      /(?:^|[\s(])'[^']+'/u,
    );
  }
  for (const text of [
    nsi,
    source("../src/folder.mjs"),
    source("../src/run.mjs"),
    source("../../../ops/desktop.ts"),
    source("../../../ops/lib/desktop.ts"),
  ])
    expect(text).not.toContain("\u2014");
});

it("uses Italian accents in the shipped text", () => {
  for (const text of [
    nsi,
    source("../src/folder.mjs"),
    source("../src/run.mjs"),
    source("../../../ops/desktop.ts"),
    source("../../../ops/lib/desktop.ts"),
  ])
    expect(text.replaceAll(/'\$\{RUN\} [^'\n]*'/g, "")).not.toMatch(
      /[aeiou]'(?=\s|[.,:"]|$)/m,
    );
});

it("shows the recorded reason, log and retry after preparation fails", () => {
  expect(nsi).toMatch(/MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow/);
  expect(nsi).toMatch(
    /Function FinishShow[\s\S]*?Installazione incompleta[\s\S]*?\$Failure[\s\S]*?Riprova/,
  );
});

it("quotes the retry email", () => {
  expect(nsi).toContain('"/EMAIL=$Email"');
});

it("shows only the reserve-inclusive directory space requirement", () => {
  expect(nsi).toMatch(/MUI_DIRECTORYPAGE_TEXT_TOP.*REQUIRED_GB/);
  expect(nsi).toMatch(/^SpaceTexts none$/m);
});
