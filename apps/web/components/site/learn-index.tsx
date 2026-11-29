import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import Image from "next/image";
import type { ComponentType, SVGProps } from "react";
import type { SiteCopy, SiteLang } from "@/lib/site/copy";
import {
  type GuideEntry,
  type GuideIconName,
  getFeaturedGuide,
} from "@/lib/site/learn";
import { guideHref } from "@/lib/site/nav";
import {
  SiteHeading,
  SiteIcon,
  SiteLink,
  SiteText,
} from "@/src/site-primitives";
import { DocsLayout } from "./docs-layout";
import {
  ArrowGlyph,
  BookGlyph,
  PlayGlyph,
  SlidersGlyph,
  SparkGlyph,
  TerminalGlyph,
  VolumeGlyph,
} from "./icons";

const ICON_MAP: Record<
  GuideIconName,
  ComponentType<SVGProps<SVGSVGElement>>
> = {
  spark: SparkGlyph,
  sliders: SlidersGlyph,
  volume: VolumeGlyph,
  play: PlayGlyph,
  arrow: ArrowGlyph,
  terminal: TerminalGlyph,
  book: BookGlyph,
};

export type LearnIndexProps = {
  guides: readonly GuideEntry[];
  featuredCoverSrc: string;
  lang: SiteLang;
  copy: SiteCopy;
};

export function LearnIndex({
  guides,
  featuredCoverSrc,
  lang,
  copy,
}: LearnIndexProps) {
  const featured = getFeaturedGuide(guides);
  const fundamentals = guides.filter((g) => g.group === "fundamentals");
  const production = guides.filter((g) => g.group === "production");
  const explore = copy.learn.exploreItems;
  const FeaturedIcon = ICON_MAP[featured.icon];

  return (
    <DocsLayout guides={guides} lang={lang} copy={copy}>
      <VStack className="site-learn-index">
        <VStack
          as="section"
          className="site-learn-head"
          data-ref-section="2"
          aria-labelledby="learn-title"
        >
          <SiteHeading
            level={1}
            id="learn-title"
            className="site-learn-head__title"
          >
            {copy.learn.title}
          </SiteHeading>
          <SiteText
            as="p"
            type="large"
            color="secondary"
            className="site-learn-head__line"
          >
            {copy.learn.line}
          </SiteText>
        </VStack>

        <VStack
          as="section"
          className="site-learn-featured"
          data-ref-section="3"
          data-ref-grid
          data-ref-grid-widths="1024,390"
          aria-labelledby="learn-featured-title"
        >
          <SiteHeading
            level={2}
            id="learn-featured-title"
            className="site-learn-group__title"
          >
            {copy.learn.featuredHeading}
          </SiteHeading>

          <HStack
            as="article"
            className="site-learn-featured__card"
            data-ref-grid
            data-ref-grid-widths="1440"
          >
            <VStack className="site-learn-featured__media">
              <Image
                src={featuredCoverSrc}
                alt={featured.heroAlt[lang]}
                fill
                unoptimized
                priority
                fetchPriority="high"
                sizes="(max-width: 767px) 336px, (max-width: 1279px) 549px, 440px"
                className="site-learn-featured__img"
              />
            </VStack>

            <VStack
              className="site-learn-featured__body"
              justify="between"
              gap={6}
            >
              <VStack
                className="site-learn-featured__icon"
                align="center"
                justify="center"
              >
                <SiteIcon icon={FeaturedIcon} size="md" color="primary" />
              </VStack>

              <VStack className="site-learn-featured__copy" gap={2}>
                <SiteHeading level={3} className="site-learn-featured__name">
                  <SiteLink
                    href={guideHref(featured.slug)}
                    color="inherit"
                    className="site-learn-featured__link"
                  >
                    {featured.title[lang]}
                  </SiteLink>
                </SiteHeading>
                <SiteText
                  as="p"
                  color="secondary"
                  className="site-learn-featured__summary"
                  data-ref-content="true"
                >
                  {featured.summary[lang]}
                </SiteText>
              </VStack>

              <HStack
                align="center"
                gap={2}
                className="site-learn-featured__cta"
              >
                <SiteText type="supporting" weight="medium" color="primary">
                  {copy.learn.featuredAction}
                </SiteText>
                <SiteIcon icon={ArrowGlyph} size="sm" color="primary" />
              </HStack>
            </VStack>
          </HStack>
        </VStack>

        <VStack
          as="section"
          className="site-learn-group"
          data-ref-section="4"
          aria-labelledby="learn-group-fundamentals"
        >
          <SiteHeading
            level={2}
            id="learn-group-fundamentals"
            className="site-learn-group__title"
          >
            {copy.learn.groups.fundamentals}
          </SiteHeading>
          <ul className="site-learn-cards" data-ref-grid>
            {fundamentals.map((guide) => {
              const IconComp = ICON_MAP[guide.icon];
              return (
                <li key={guide.slug} className="site-learn-card">
                  <VStack
                    className="site-learn-card__icon"
                    align="center"
                    justify="center"
                  >
                    <SiteIcon icon={IconComp} size="md" color="primary" />
                  </VStack>
                  <VStack className="site-learn-card__copy" gap={2}>
                    <SiteHeading level={3} className="site-learn-card__title">
                      <SiteLink
                        href={guideHref(guide.slug)}
                        color="inherit"
                        className="site-learn-card__link"
                      >
                        {guide.title[lang]}
                      </SiteLink>
                    </SiteHeading>
                    <SiteText
                      as="p"
                      type="supporting"
                      color="secondary"
                      className="site-learn-card__summary"
                    >
                      {guide.summary[lang]}
                    </SiteText>
                  </VStack>
                </li>
              );
            })}
          </ul>
        </VStack>

        <VStack
          as="section"
          className="site-learn-group"
          data-ref-section="5"
          aria-labelledby="learn-group-production"
        >
          <SiteHeading
            level={2}
            id="learn-group-production"
            className="site-learn-group__title"
          >
            {copy.learn.groups.production}
          </SiteHeading>
          <ul className="site-learn-cards" data-ref-grid>
            {production.map((guide) => {
              const IconComp = ICON_MAP[guide.icon];
              return (
                <li key={guide.slug} className="site-learn-card">
                  <VStack
                    className="site-learn-card__icon"
                    align="center"
                    justify="center"
                  >
                    <SiteIcon icon={IconComp} size="md" color="primary" />
                  </VStack>
                  <VStack className="site-learn-card__copy" gap={2}>
                    <SiteHeading level={3} className="site-learn-card__title">
                      <SiteLink
                        href={guideHref(guide.slug)}
                        color="inherit"
                        className="site-learn-card__link"
                      >
                        {guide.title[lang]}
                      </SiteLink>
                    </SiteHeading>
                    <SiteText
                      as="p"
                      type="supporting"
                      color="secondary"
                      className="site-learn-card__summary"
                    >
                      {guide.summary[lang]}
                    </SiteText>
                  </VStack>
                </li>
              );
            })}
          </ul>
        </VStack>

        <VStack
          as="section"
          className="site-learn-group"
          data-ref-section="6"
          aria-labelledby="learn-group-explore"
        >
          <SiteHeading
            level={2}
            id="learn-group-explore"
            className="site-learn-group__title"
          >
            {copy.learn.groups.explore}
          </SiteHeading>
          <ul className="site-learn-cards" data-ref-grid>
            {explore.map((item) => {
              const IconComp = ICON_MAP[item.icon];
              return (
                <li key={item.href} className="site-learn-card">
                  <VStack
                    className="site-learn-card__icon"
                    align="center"
                    justify="center"
                  >
                    <SiteIcon icon={IconComp} size="md" color="primary" />
                  </VStack>
                  <VStack className="site-learn-card__copy" gap={2}>
                    <SiteHeading level={3} className="site-learn-card__title">
                      <SiteLink
                        href={item.href}
                        color="inherit"
                        className="site-learn-card__link"
                      >
                        {item.title}
                      </SiteLink>
                    </SiteHeading>
                    <SiteText
                      as="p"
                      type="supporting"
                      color="secondary"
                      className="site-learn-card__summary"
                    >
                      {item.summary}
                    </SiteText>
                  </VStack>
                </li>
              );
            })}
          </ul>
        </VStack>
      </VStack>
    </DocsLayout>
  );
}
