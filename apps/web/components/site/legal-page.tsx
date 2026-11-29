import { VStack } from "@astryxdesign/core/VStack";
import type { SiteLang } from "@/lib/site/copy";
import { SiteHeading, SiteLink, SiteText } from "@/src/site-primitives";
import drafts from "../../../../content/legal/drafts.json";

export type LegalSlug = "privacy" | "terms";
export { drafts };

export function LegalPage({ slug, lang }: { slug: LegalSlug; lang: SiteLang }) {
  const { banner, contents, [slug]: document } = drafts[lang];
  return (
    <>
      <VStack
        as="section"
        className="site-legal-head"
        data-ref-section="0"
        data-ref-content
        hAlign="center"
        gap={6}
      >
        <SiteHeading level={1} className="site-legal-title">
          {document.title}
        </SiteHeading>
        <SiteText as="p" className="site-legal-notice">
          {banner}
        </SiteText>
      </VStack>
      <VStack className="site-legal-body" data-ref-section="1">
        <VStack
          className="site-legal-grid"
          data-ref-grid
          data-ref-grid-widths="1024,1440"
        >
          <VStack
            as="nav"
            aria-label={contents}
            gap={3}
            className="site-legal-index"
          >
            <SiteText weight="bold">{contents}</SiteText>
            {document.sections.map(([heading], index) => (
              <SiteLink key={heading} href={`#section-${index + 1}`}>
                {heading}
              </SiteLink>
            ))}
          </VStack>
          <VStack
            as="article"
            data-ref-content
            className="site-legal-prose"
            gap={8}
          >
            {document.sections.map(([heading, body], index) => (
              <VStack key={heading} gap={2}>
                <SiteHeading
                  level={2}
                  id={`section-${index + 1}`}
                  tabIndex={-1}
                >
                  {heading}
                </SiteHeading>
                <SiteText as="p">{body}</SiteText>
              </VStack>
            ))}
          </VStack>
        </VStack>
      </VStack>
    </>
  );
}
