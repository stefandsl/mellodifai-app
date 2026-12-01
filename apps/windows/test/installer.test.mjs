import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { folderProblem } from "../src/folder.mjs";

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
  expect(nsi).toMatch(/^\s*AddSize /m);
  expect(nsi).not.toMatch(/disco diverso da C:|disco di sistema/);
});

it("ships branded welcome and finish artwork", () => {
  expect(nsi).toMatch(/!define MUI_WELCOMEFINISHPAGE_BITMAP/);
  expect(source("../src/build.mjs")).toMatch(/wizardBitmap/);
});

it("fits component names and explains the choices even before hover", () => {
  expect(nsi).toMatch(/MUI_COMPONENTSPAGE_TEXT_DESCRIPTION_INFO/);
  for (const [, label, id] of nsi.matchAll(/^Section "([^"]+)" (Sec\w+)/gm)) {
    expect(label.length).toBeLessThanOrEqual(18);
    expect(nsi).toContain("MUI_DESCRIPTION_TEXT " + "$" + "{" + id + "}");
  }
});

it("uses Italian accents in the shipped text", () => {
  for (const text of [
    nsi,
    source("../src/folder.mjs"),
    source("../src/run.mjs"),
  ])
    expect(text).not.toMatch(
      /\b(?:ne|puo|gia|e|cosi|perche|finche)'(?=\s|[.,:"])/i,
    );
});

it("shows the recorded reason, log and retry after preparation fails", () => {
  expect(nsi).toMatch(/MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow/);
  expect(nsi).toMatch(
    /Function FinishShow[\s\S]*?Installazione incompleta[\s\S]*?\$Failure[\s\S]*?Riprova/,
  );
});
