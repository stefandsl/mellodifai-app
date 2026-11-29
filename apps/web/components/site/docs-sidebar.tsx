import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import type { SiteCopy, SiteLang } from "@/lib/site/copy";
import type { GuideEntry } from "@/lib/site/learn";
import { guideHref, href } from "@/lib/site/nav";
import {
  SiteIcon,
  SiteIconButton,
  SiteLink,
  SiteText,
} from "@/src/site-primitives";
import { BrandMark } from "./brand";
import { CloseGlyph, MenuGlyph } from "./icons";

export type DocsSidebarProps = {
  guides: readonly GuideEntry[];
  activeSlug?: string;
  lang: SiteLang;
  copy: SiteCopy;
};

export function DocsSidebar({
  guides,
  activeSlug,
  lang,
  copy,
}: DocsSidebarProps) {
  const fundamentals = guides.filter((g) => g.group === "fundamentals");
  const production = guides.filter((g) => g.group === "production");
  const explore = copy.learn.exploreItems;

  const renderGroupLinks = (groupGuides: readonly GuideEntry[]) => (
    <ul className="site-docs-sidebar__list">
      {groupGuides.map((guide) => {
        const isCurrent = guide.slug === activeSlug;
        const h2Headings = guide.headings.filter((h) => h.level === 2);
        return (
          <li key={guide.slug} className="site-docs-sidebar__item">
            <SiteLink
              href={guideHref(guide.slug)}
              color="inherit"
              className="site-docs-sidebar__link"
              aria-current={isCurrent ? "page" : undefined}
              data-docs-nav-slug={guide.slug}
            >
              {guide.title[lang]}
            </SiteLink>
            {isCurrent && h2Headings.length > 0 ? (
              <ul
                className="site-docs-sidebar__toc"
                aria-label={copy.learn.tocLabel}
                lang={lang !== guide.contentLang ? guide.contentLang : undefined}
                data-docs-toc="true"
              >
                {h2Headings.map((heading, idx) => (
                  <li key={heading.id} className="site-docs-sidebar__toc-item">
                    <SiteLink
                      href={`#${heading.id}`}
                      color="inherit"
                      className="site-docs-sidebar__toc-link"
                      aria-current={idx === 0 ? "location" : undefined}
                      data-docs-heading-link={heading.id}
                    >
                      {heading.text}
                    </SiteLink>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );

  const renderNavGroups = (idPrefix: string) => (
    <ul className="site-docs-sidebar__groups">
      <li className="site-docs-sidebar__group">
        <SiteText
          type="supporting"
          weight="semibold"
          color="primary"
          id={`${idPrefix}-fundamentals`}
          className="site-docs-sidebar__group-title"
        >
          {copy.learn.groups.fundamentals}
        </SiteText>
        {renderGroupLinks(fundamentals)}
      </li>
      <li className="site-docs-sidebar__group">
        <SiteText
          type="supporting"
          weight="semibold"
          color="primary"
          id={`${idPrefix}-production`}
          className="site-docs-sidebar__group-title"
        >
          {copy.learn.groups.production}
        </SiteText>
        {renderGroupLinks(production)}
      </li>
      <li className="site-docs-sidebar__group">
        <SiteText
          type="supporting"
          weight="semibold"
          color="primary"
          id={`${idPrefix}-explore`}
          className="site-docs-sidebar__group-title"
        >
          {copy.learn.groups.explore}
        </SiteText>
        <ul className="site-docs-sidebar__list">
          {explore.map((item) => (
            <li key={item.href} className="site-docs-sidebar__item">
              <SiteLink
                href={item.href}
                color="inherit"
                className="site-docs-sidebar__link"
              >
                {item.title}
              </SiteLink>
            </li>
          ))}
        </ul>
      </li>
    </ul>
  );

  return (
    <VStack
      as="aside"
      className="site-docs-sidebar"
      data-ref-section="0"
      aria-label={copy.learn.sidebarLabel}
    >
      <HStack
        className="site-docs-sidebar__top"
        align="center"
        justify="between"
        gap={3}
      >
        <HStack align="center" gap={2} className="site-docs-sidebar__brand">
          <SiteLink
            href={href("home")}
            label={copy.brandHome}
            color="inherit"
            className="site-docs-sidebar__home"
          >
            <BrandMark />
          </SiteLink>
          <SiteText color="secondary" aria-hidden="true">
            /
          </SiteText>
          <SiteLink
            href={href("guides")}
            color="inherit"
            className="site-docs-sidebar__section"
            aria-current={!activeSlug ? "page" : undefined}
          >
            {copy.learn.sectionName}
          </SiteLink>
        </HStack>

        <SiteIconButton
          label={copy.learn.menuOpenLabel}
          icon={<SiteIcon icon={MenuGlyph} size="sm" color="inherit" />}
          variant="ghost"
          size="sm"
          className="site-docs-sidebar__toggle"
          aria-expanded={false}
          aria-controls="site-docs-drawer"
          data-docs-drawer-toggle="true"
          data-label-open={copy.learn.menuOpenLabel}
          data-label-close={copy.learn.menuCloseLabel}
        />
      </HStack>

      <nav
        className="site-docs-sidebar__nav"
        aria-label={copy.learn.sidebarLabel}
      >
        {renderNavGroups("sidebar")}
      </nav>

      <VStack
        id="site-docs-drawer"
        className="site-docs-drawer"
        data-docs-drawer="true"
        hidden
      >
        <HStack
          className="site-docs-drawer__head"
          align="center"
          justify="between"
          gap={2}
        >
          <SiteText weight="semibold" color="primary">
            {copy.learn.sectionName}
          </SiteText>
          <SiteIconButton
            label={copy.learn.menuCloseLabel}
            icon={<SiteIcon icon={CloseGlyph} size="sm" color="inherit" />}
            variant="ghost"
            size="sm"
            className="site-docs-drawer__close"
            data-docs-drawer-close="true"
          />
        </HStack>
        <nav
          className="site-docs-drawer__nav"
          aria-label={copy.learn.sidebarLabel}
        >
          {renderNavGroups("drawer")}
        </nav>
      </VStack>
    </VStack>
  );
}
