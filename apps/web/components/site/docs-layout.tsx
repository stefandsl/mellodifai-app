import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import type { ReactNode } from "react";
import type { SiteCopy, SiteLang } from "@/lib/site/copy";
import type { GuideEntry } from "@/lib/site/learn";
import { href } from "@/lib/site/nav";
import { SiteButtonLink, SiteLink, SiteText } from "@/src/site-primitives";
import { DocsSidebar } from "./docs-sidebar";

export type DocsLayoutProps = {
  guides: readonly GuideEntry[];
  activeGuide?: GuideEntry;
  lang: SiteLang;
  copy: SiteCopy;
  children: ReactNode;
};

export function DocsLayout({
  guides,
  activeGuide,
  lang,
  copy,
  children,
}: DocsLayoutProps) {
  return (
    <VStack className="site site-docs">
      <SiteLink href="#main" className="site-skip" color="inherit">
        {copy.skip}
      </SiteLink>

      <DocsSidebar
        guides={guides}
        activeSlug={activeGuide?.slug}
        lang={lang}
        copy={copy}
      />

      <VStack className="site-docs-stage">
        <HStack
          as="header"
          className="site-docs-header"
          data-ref-section="1"
          align="center"
          justify="between"
          gap={4}
        >
          <nav
            className="site-docs-breadcrumb"
            aria-label={copy.learn.breadcrumbLabel}
          >
            <ol className="site-docs-breadcrumb__list">
              <li className="site-docs-breadcrumb__item">
                {activeGuide ? (
                  <SiteLink
                    href={href("guides")}
                    color="secondary"
                    className="site-docs-breadcrumb__link"
                  >
                    {copy.learn.sectionName}
                  </SiteLink>
                ) : (
                  <SiteText
                    weight="medium"
                    color="primary"
                    aria-current="page"
                    className="site-docs-breadcrumb__current"
                  >
                    {copy.learn.sectionName}
                  </SiteText>
                )}
              </li>
              {activeGuide ? (
                <li className="site-docs-breadcrumb__item">
                  <SiteText
                    color="secondary"
                    aria-hidden="true"
                    className="site-docs-breadcrumb__sep"
                  >
                    /
                  </SiteText>
                  <SiteText
                    weight="medium"
                    color="primary"
                    aria-current="page"
                    className="site-docs-breadcrumb__current"
                  >
                    {activeGuide.title[lang]}
                  </SiteText>
                </li>
              ) : null}
            </ol>
          </nav>

          <SiteButtonLink
            href={href("start")}
            label={copy.learn.openStudio}
            variant="secondary"
            size="md"
            className="site-button--inverted site-docs-header__cta"
          >
            {copy.learn.openStudio}
          </SiteButtonLink>
        </HStack>

        <VStack as="main" id="main" className="site-docs-main" tabIndex={-1}>
          <SiteText
            as="p"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="site-sr-only"
            data-learn-status="true"
          >
            {""}
          </SiteText>
          {children}
        </VStack>
      </VStack>
    </VStack>
  );
}
