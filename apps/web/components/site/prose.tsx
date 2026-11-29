import { VStack } from "@astryxdesign/core/VStack";
import {
  type ComponentProps,
  type ComponentType,
  Fragment,
  type ReactNode,
} from "react";
import type { SiteCopy, SiteLang } from "@/lib/site/copy";
import {
  type GuideBlock,
  type GuideInline,
  parseGuideInline,
} from "@/lib/site/learn";
import { getRecipeBySlug } from "@/lib/site/recipes";
import { SiteHeading, SiteLink, SiteText } from "@/src/site-primitives";
import { ClipPlayer } from "./clip-player";
import { CopyBox } from "./copy-box";

// @astryxdesign/core/VStack forwards standard HTML attributes at runtime,
// including `lang`, even though its public prop type omits `lang`.
const ProseStack = VStack as ComponentType<
  ComponentProps<typeof VStack> & { lang?: string }
>;

function inlineKeyText(inlines: readonly GuideInline[]): string {
  return inlines
    .map((node) => {
      switch (node.type) {
        case "text":
        case "code":
          return node.text;
        case "link":
          return `${node.label}:${node.href}`;
        case "strong":
        case "em":
          return inlineKeyText(node.children);
        default:
          return "";
      }
    })
    .join("");
}

function renderInlines(
  inlines: readonly GuideInline[],
  keyPrefix: string,
): ReactNode[] {
  const seen = new Map<string, number>();
  return inlines.map((node) => {
    const rawKey = `${keyPrefix}-${node.type}-${inlineKeyText([node]).slice(0, 32)}`;
    const count = seen.get(rawKey) ?? 0;
    seen.set(rawKey, count + 1);
    const key = count === 0 ? rawKey : `${rawKey}-${count}`;
    switch (node.type) {
      case "text":
        return <Fragment key={key}>{node.text}</Fragment>;
      case "strong":
        return (
          <strong key={key} className="site-prose__strong">
            {renderInlines(node.children, `${key}-b`)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className="site-prose__em">
            {renderInlines(node.children, `${key}-i`)}
          </em>
        );
      case "code":
        return (
          <code key={key} className="site-prose__code">
            {node.text}
          </code>
        );
      case "link": {
        const isExternal = /^https?:\/\//iu.test(node.href);
        return (
          <SiteLink
            key={key}
            href={node.href}
            color="accent"
            hasUnderline
            className="site-prose__link"
            rel={isExternal ? "noopener noreferrer" : undefined}
          >
            {node.label}
          </SiteLink>
        );
      }
      default:
        return null;
    }
  });
}

export type ProseProps = {
  blocks: readonly GuideBlock[];
  lang: SiteLang;
  contentLang: SiteLang;
  copy: SiteCopy;
  sectionIndex?: string;
};

export function Prose({
  blocks,
  lang,
  contentLang,
  copy,
  sectionIndex = "3",
}: ProseProps) {
  const uiLang = lang !== contentLang ? lang : undefined;
  let cardsGridMarked = false;
  let copyIdx = 0;

  return (
    <ProseStack
      as="section"
      className="site-prose"
      data-ref-section={sectionIndex}
      lang={lang !== contentLang ? contentLang : undefined}
      gap={6}
    >
      {blocks.map((block, index) => {
        const key = `block-${index}-${block.type}`;
        switch (block.type) {
          case "heading":
            return (
              <SiteHeading
                key={key}
                id={block.id}
                tabIndex={-1}
                level={block.level}
                className={
                  block.level === 2 ? "site-prose__h2" : "site-prose__h3"
                }
                data-docs-heading={block.level === 2 ? block.id : undefined}
              >
                {renderInlines(block.inlines, `${key}-h`)}
              </SiteHeading>
            );
          case "paragraph":
            return (
              <SiteText
                key={key}
                as="p"
                color="secondary"
                className="site-prose__p"
              >
                {renderInlines(block.inlines, `${key}-p`)}
              </SiteText>
            );
          case "list": {
            const ListTag = block.ordered ? "ol" : "ul";
            return (
              <VStack
                key={key}
                as={ListTag}
                gap={2}
                className={
                  block.ordered
                    ? "site-prose__list site-prose__list--ordered"
                    : "site-prose__list"
                }
              >
                {block.items.map((itemInlines, itemIndex) => {
                  const itemKey = `${key}-li-${itemIndex}`;
                  return (
                    <li key={itemKey} className="site-prose__list-item">
                      <SiteText
                        color="secondary"
                        className="site-prose__list-text"
                      >
                        {renderInlines(itemInlines, itemKey)}
                      </SiteText>
                    </li>
                  );
                })}
              </VStack>
            );
          }
          case "copy": {
            const currentCopyIdx = copyIdx;
            copyIdx += 1;
            const copyLabel =
              block.label || `${copy.learn.copyButton} ${currentCopyIdx + 1}`;
            return (
              <CopyBox
                key={key}
                text={block.text}
                copyLabel={copyLabel}
                buttonText={copy.learn.copyButton}
                buttonLang={uiLang}
                kind={block.lang || "code"}
                caption={block.label || block.lang}
                className="site-prose__copy"
                boxAttr={String(currentCopyIdx)}
                codeAttr={String(currentCopyIdx)}
                btnAttr={String(currentCopyIdx)}
              />
            );
          }
          case "clip": {
            const recipe = getRecipeBySlug(block.recipeSlug);
            if (!recipe) return null;
            const isVideo = /\.(mp4|webm)$/iu.test(recipe.media.example);
            return (
              <VStack
                key={key}
                className="site-prose__clip"
                {...{ lang: uiLang }}
                gap={2}
              >
                <ClipPlayer
                  slug={recipe.slug}
                  title={recipe.title[lang]}
                  lyricLine={
                    recipe.highlights[0]?.[lang] ?? recipe.summary[lang]
                  }
                  coverSrc={recipe.mediaUrls.cover}
                  mediaSrc={recipe.mediaUrls.example}
                  isVideo={isVideo}
                  estimatedSeconds={recipe.estimate.seconds}
                  copy={copy.recipeDetail.player}
                  priority={false}
                />
              </VStack>
            );
          }
          case "cards": {
            const markRefGrid = !cardsGridMarked;
            if (markRefGrid) cardsGridMarked = true;
            return (
              <ul
                key={key}
                className="site-prose__cards"
                {...(markRefGrid
                  ? {
                      "data-ref-grid": "",
                      "data-ref-grid-widths": "1440,1024",
                    }
                  : {})}
              >
                {block.items.map((item, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: Markdown cards are static and may repeat titles.
                  <li key={`${key}-card-${index}`} className="site-prose__card">
                    <SiteText
                      as="p"
                      weight="semibold"
                      color="primary"
                      className="site-prose__card-title"
                    >
                      {renderInlines(
                        parseGuideInline(item.title),
                        `${key}-title-${index}`,
                      )}
                    </SiteText>
                    <SiteText
                      as="p"
                      type="supporting"
                      color="secondary"
                      className="site-prose__card-text"
                    >
                      {renderInlines(
                        parseGuideInline(item.text),
                        `${key}-text-${index}`,
                      )}
                    </SiteText>
                  </li>
                ))}
              </ul>
            );
          }
          default:
            return null;
        }
      })}
    </ProseStack>
  );
}
