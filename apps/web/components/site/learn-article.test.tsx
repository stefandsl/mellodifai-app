import { render, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { SITE_COPY } from "@/lib/site/copy";
import { loadGuides } from "@/lib/site/learn";
import { LearnArticle } from "./learn-article";
import { Prose } from "./prose";

const guides = loadGuides();
const props = { copy: SITE_COPY.it, lang: "it", contentLang: "en" } as const;

it("renders every sidebar destination as a programmatically focusable heading", () => {
  for (const guide of guides) {
    const html = renderToStaticMarkup(
      <Prose {...props} blocks={guide.blocks} />,
    );
    const doc = new DOMParser().parseFromString(html, "text/html");
    const headings = doc.querySelectorAll("[data-docs-heading]");
    expect(headings.length).toBeGreaterThan(0);
    for (const heading of headings) {
      expect(heading.getAttribute("tabindex")).toBe("-1");
    }
  }
});

it("renders inline markup in both parts of a card", () => {
  const view = render(
    <Prose
      {...props}
      blocks={[
        {
          type: "cards",
          items: [{ title: "A **label**", text: "Use `idempotency_key`." }],
        },
      ]}
    />,
  );
  expect(view.getByText("label").tagName).toBe("STRONG");
  expect(view.getByText("idempotency_key").tagName).toBe("CODE");
});

it("gives repeated card titles distinct React keys", () => {
  const warnings = vi.spyOn(console, "error");
  try {
    render(
      <Prose
        {...props}
        blocks={[
          {
            type: "cards",
            items: [
              { title: "Format", text: "First" },
              { title: "Format", text: "Second" },
            ],
          },
        ]}
      />,
    );
    expect(warnings.mock.calls.flat().join(" ")).not.toMatch(/same key/i);
  } finally {
    warnings.mockRestore();
  }
});

it("uses Italian for localized clip and button text inside an English guide", () => {
  const { container } = render(<Prose {...props} blocks={guides[0].blocks} />);
  for (const selector of [
    ".site-clip__poster",
    ".site-clip__lyric",
    "[data-btn-label]",
  ]) {
    expect(
      container.querySelector(selector)?.closest("[lang]"),
    ).toHaveAttribute("lang", "it");
  }
  expect(
    container.querySelector(".site-copy-box__caption")?.closest("[lang]"),
  ).toHaveAttribute("lang", "en");
});

it("keeps the next title out of the article outline", () => {
  const view = render(
    <LearnArticle
      guides={guides}
      guide={guides[0]}
      heroCoverSrc={guides[0].heroCover}
      {...props}
    />,
  );
  const pager = within(
    view.getByRole("navigation", { name: props.copy.learn.pagerLabel }),
  );
  expect(pager.getByText(guides[1].title.it)).toBeVisible();
  expect(pager.queryByRole("heading")).toBeNull();
});
