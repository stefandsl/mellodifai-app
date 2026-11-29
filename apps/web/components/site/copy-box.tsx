import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { SiteButton, SiteIcon, SiteText } from "@/src/site-primitives";
import { CopyGlyph } from "./icons";

export type CopyBoxProps = {
  text: string;
  copyLabel: string;
  buttonText: string;
  buttonLang?: string;
  kind?: string;
  caption?: string;
  className?: string;
  boxAttr?: string;
  codeAttr?: string;
  btnAttr?: string;
  hidden?: boolean;
};

// Shared copyable code/prompt box (C08 contract reused by C12 Guides and future pages).
// Server-rendered with plain accessible controls; lib/site/islands/copy-box.ts wires
// clipboard write + SSR role="status" announcements.
export function CopyBox({
  text,
  copyLabel,
  buttonText,
  buttonLang,
  kind = "code",
  caption,
  className,
  boxAttr,
  codeAttr,
  btnAttr,
  hidden,
}: CopyBoxProps) {
  return (
    <VStack
      className={className ? `site-copy-box ${className}` : "site-copy-box"}
      gap={2}
      data-copy-box="true"
      data-step-copy-box={boxAttr}
      hidden={hidden}
    >
      {caption ? (
        <HStack
          className="site-copy-box__head"
          align="center"
          justify="between"
          gap={2}
        >
          <SiteText
            type="code"
            color="secondary"
            className="site-copy-box__caption"
          >
            {caption}
          </SiteText>
        </HStack>
      ) : null}
      <VStack className="site-copy-box__code-wrap">
        <pre className="site-copy-box__pre">
          <code className="site-copy-box__code" data-step-copy-code={codeAttr}>
            {text}
          </code>
        </pre>
      </VStack>
      <SiteButton
        label={copyLabel}
        variant="secondary"
        size="sm"
        className="site-copy-box__btn"
        icon={<SiteIcon icon={CopyGlyph} size="sm" color="inherit" />}
        data-copy-button="true"
        data-step-copy-btn={btnAttr}
        data-copy-text={text}
        data-copy-label={copyLabel}
        data-copy-kind={kind}
      >
        <SiteText lang={buttonLang} color="inherit" data-btn-label="true">
          {buttonText}
        </SiteText>
      </SiteButton>
    </VStack>
  );
}
