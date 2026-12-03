import { expect, it } from "vitest";
import { PROMPT_EXAMPLES } from "./rotating-placeholder";

it("accents Monday in the Italian create prompt", () => {
  expect(
    PROMPT_EXAMPLES.it.find((example) => example.includes("mattina")),
  ).toContain("lunedì mattina");
});
