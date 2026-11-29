import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import Image from "next/image";
import type { SiteCopy, SiteLang } from "@/lib/site/copy";
import { type GuideEntry, getGuideNeighbors } from "@/lib/site/learn";
import { guideHref, href } from "@/lib/site/nav";
import {
  SiteButtonLink,
  SiteHeading,
  SiteIcon,
  SiteLink,
  SiteText,
} from "@/src/site-primitives";
import { DocsLayout } from "./docs-layout";
import { ArrowGlyph, ChevronLeftGlyph } from "./icons";
import { Prose } from "./prose";

export type LearnArticleProps = {
  guide: GuideEntry;
  guides: readonly GuideEntry[];
  heroCoverSrc: string;
  lang: SiteLang;
  copy: SiteCopy;
};

export function LearnArticle({
  guide,
  guides,
  heroCoverSrc,
  lang,
  copy,
}: LearnArticleProps) {
  const { previous, next } = getGuideNeighbors(guides, guide.slug);

  return (
    <DocsLayout guides={guides} activeGuide={guide} lang={lang} copy={copy}>
      <VStack
        as="article"
        className={
          guide.featured
            ? "site-learn-article site-learn-article--featured"
            : "site-learn-article"
        }
        {...{ lang: guide.contentLang }}
      >
        <VStack
          as="header"
          {...{ lang }}
          className="site-learn-article__head"
          data-ref-section="2"
          data-ref-grid
          data-ref-grid-widths="1024,390"
        >
          <SiteHeading level={1} className="site-learn-article__title">
            {guide.title[lang]}
          </SiteHeading>

          <SiteText
            as="p"
            type="large"
            color="secondary"
            className="site-learn-article__intro"
          >
            {guide.summary[lang]}
          </SiteText>

          <VStack as="figure" className="site-learn-article__hero">
            <VStack className="site-learn-article__media">
              <Image
                src={heroCoverSrc}
                alt={guide.heroAlt[lang]}
                fill
                unoptimized
                priority
                fetchPriority="high"
                sizes="(max-width: 767px) 358px, (max-width: 1279px) 651px, 720px"
                className="site-learn-article__img"
              />
            </VStack>
            <HStack
              as="figcaption"
              className="site-learn-article__details"
              data-ref-grid
              data-ref-grid-widths="1440"
            >
              <SiteText>{guide.readTime}</SiteText>
              <SiteText>{copy.learn.groups[guide.group]}</SiteText>
              <SiteText>
                {new Intl.DisplayNames([lang], { type: "language" }).of(
                  guide.contentLang,
                )}
              </SiteText>
            </HStack>
          </VStack>
        </VStack>

        <Prose
          blocks={guide.blocks}
          lang={lang}
          contentLang={guide.contentLang}
          copy={copy}
          sectionIndex="3"
        />

        <VStack
          as="nav"
          {...{ lang }}
          className="site-learn-pager"
          data-ref-section="4"
          aria-label={copy.learn.pagerLabel}
          gap={4}
        >
          {next ? (
            <VStack className="site-learn-pager__card" gap={3}>
              <SiteText
                type="supporting"
                color="secondary"
                className="site-learn-pager__eyebrow"
              >
                {copy.learn.nextLabel}
              </SiteText>
              <HStack
                className="site-learn-pager__row"
                align="center"
                justify="between"
                gap={5}
              >
                <VStack className="site-learn-pager__meta" gap={1}>
                  <SiteText as="p" className="site-learn-pager__title">
                    {next.title[lang]}
                  </SiteText>
                  <SiteText
                    as="p"
                    type="supporting"
                    color="secondary"
                    className="site-learn-pager__summary"
                  >
                    {next.summary[lang]}
                  </SiteText>
                </VStack>
                <SiteButtonLink
                  href={guideHref(next.slug)}
                  label={`${copy.learn.nextLabel}: ${next.title[lang]}`}
                  variant="secondary"
                  size="md"
                  className="site-button--inverted site-learn-pager__next"
                  icon={
                    <SiteIcon icon={ArrowGlyph} size="sm" color="inherit" />
                  }
                  data-learn-next="true"
                >
                  {copy.learn.nextAction}
                </SiteButtonLink>
              </HStack>
            </VStack>
          ) : null}

          <HStack
            className="site-learn-pager__sub"
            align="center"
            justify="between"
            gap={4}
            wrap="wrap"
          >
            {previous ? (
              <SiteLink
                href={guideHref(previous.slug)}
                color="secondary"
                className="site-learn-pager__prev"
                data-learn-prev="true"
              >
                <HStack align="center" gap={1.5}>
                  <SiteIcon icon={ChevronLeftGlyph} size="sm" color="inherit" />
                  <SiteText color="inherit">
                    {`${copy.learn.previousLabel}: ${previous.title[lang]}`}
                  </SiteText>
                </HStack>
              </SiteLink>
            ) : (
              <SiteLink
                href={href("guides")}
                color="secondary"
                className="site-learn-pager__all"
                data-learn-all="true"
              >
                <HStack align="center" gap={1.5}>
                  <SiteIcon icon={ChevronLeftGlyph} size="sm" color="inherit" />
                  <SiteText color="inherit">{copy.learn.allGuides}</SiteText>
                </HStack>
              </SiteLink>
            )}

            {previous ? (
              <SiteLink
                href={href("guides")}
                color="secondary"
                className="site-learn-pager__all"
                data-learn-all="true"
              >
                {copy.learn.allGuides}
              </SiteLink>
            ) : null}
          </HStack>
        </VStack>
      </VStack>
    </DocsLayout>
  );
}
