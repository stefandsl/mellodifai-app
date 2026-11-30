import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it.each(["audio-editor", "rewrite-panel"])(
  "%s separates package imports from studio imports",
  (name) => {
    const source = readFileSync(
      resolve("components/studio/editor", `${name}.tsx`),
      "utf8",
    );
    const boundary = source.slice(0, source.indexOf('from "@/'));
    expect(boundary).toMatch(/from "[^"]+";\r?\n\r?\nimport [^;]*$/u);
  },
);
