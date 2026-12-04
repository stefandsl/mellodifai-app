import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { appWindowArgs } from "../lib/desktop.js";
import { fixture } from "./native/fixtures.js";

it("reopens the sign-in window maximized only for a saved boolean preference", () => {
  const profile = fixture();
  mkdirSync(join(profile, "Default"));
  const page = pathToFileURL(join(profile, "sign-in.html"));
  const area = { left: 0, top: 0, width: 1200, height: 900 };
  for (const maximized of [true, false, "true", undefined]) {
    const rect = { left: 30, top: 40, right: 930, bottom: 740, maximized };
    const placement = ("_" + page.pathname)
      .split(".")
      .reduceRight<object>((value, part) => ({ [part]: value }), rect);
    writeFileSync(
      join(profile, "Default", "Preferences"),
      JSON.stringify({
        browser: { app_window_placement: placement },
      }),
    );
    const args = appWindowArgs(page.href, profile, [area]);
    expect(args.includes("--start-maximized")).toBe(maximized === true);
    const geometry = args.filter((arg) => arg.startsWith("--window-"));
    expect(geometry).toEqual(
      maximized === true
        ? []
        : ["--window-position=30,40", "--window-size=900,700"],
    );
  }
});
