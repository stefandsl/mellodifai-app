// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  loadGuides,
  parseGuideInline,
  parseGuideMarkdown,
  sanitizeGuideHref,
} from "./learn";

it("loads the six ordered guides and resolves all embedded clips from the catalog", () => {
  const guides = loadGuides();
  expect(guides.map((g) => g.order)).toEqual([1, 2, 3, 4, 5, 6]);
  for (const g of guides) {
    expect(g.headings.length).toBeGreaterThan(1);
    expect(g.title.it).toBeTruthy();
    expect(g.contentLang).toBe("en");
  }
});
it("keeps HTML literal, filters unsafe links, and only emits supported heading levels", () => {
  for (const href of [
    "javascript:alert",
    "data:text/html,x",
    "//example.com",
    "/\\example.com",
    "/a\nb",
  ])
    expect(sanitizeGuideHref(href)).toBeNull();
  expect(parseGuideInline("<a>[open](javascript:alert)</a>")).toEqual([
    { type: "text", text: "<a>open</a>" },
  ]);
  expect(parseGuideInline("[learn](/learn)")).toEqual([
    { type: "link", label: "learn", href: "/learn" },
  ]);
  const doc = parseGuideMarkdown(
    "#### Refrain\n###### Refrain\n:::unknown\nTail",
  );
  expect(doc.headings.map((h) => [h.level, h.id])).toEqual([
    [2, "refrain"],
    [3, "refrain-2"],
  ]);
  expect(doc.blocks.at(-1)).toEqual({
    type: "paragraph",
    inlines: [{ type: "text", text: ":::unknown Tail" }],
  });
});
