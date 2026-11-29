import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { drafts, LegalPage } from "./legal-page";

for (const lang of ["it", "en"] as const) {
  for (const slug of ["privacy", "terms"] as const) {
    it(`includes the ${lang} draft notice and all ${slug} sections in the initial HTML`, () => {
      const root = new DOMParser().parseFromString(
        renderToStaticMarkup(<LegalPage slug={slug} lang={lang} />),
        "text/html",
      );
      const copy = drafts[lang];
      expect(root.querySelectorAll("h1")).toHaveLength(1);
      expect(root.querySelector("h1")?.textContent).toBe(copy[slug].title);
      expect(root.querySelector(".site-legal-notice")?.textContent).toBe(
        copy.banner,
      );
      const links = Array.from(
        root.querySelectorAll<HTMLAnchorElement>("nav a"),
      );
      expect(links).toHaveLength(copy[slug].sections.length);
      for (const [i, [heading, paragraph]] of copy[slug].sections.entries()) {
        const target = root.getElementById(links[i].hash.slice(1));
        expect(target?.tagName).toBe("H2");
        expect(target?.textContent).toBe(heading);
        expect(target?.nextElementSibling?.textContent).toBe(paragraph);
      }
    });
  }
}
