import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import transform from "./abortable-action-loader.cjs";

const resolve = createRequire(import.meta.url).resolve;
it.each(["client", "esm/client"])(
  "patches the installed Next %s action transport and fails closed on drift",
  (dir) => {
    const source = readFileSync(
      resolve(
        `next/dist/${dir}/components/router-reducer/reducers/server-action-reducer.js`,
      ),
      "utf8",
    );
    expect(transform(source)).toMatch(
      /signal\?\.onStudioPostStart\?\.\(state\.canonicalUrl\);\s+res = await/,
    );
    expect(transform(source)).toContain("method: 'POST',\n            signal,");
    expect(() => transform(source.replace("res = await", "res=await"))).toThrow(
      "Next Server Action transport changed",
    );
    expect(() =>
      transform(source.replace("method: 'POST'", "method: postMethod")),
    ).toThrow("Next Server Action transport changed");
  },
);
