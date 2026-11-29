import { Kbd } from "@astryxdesign/core/Kbd";
import { VStack } from "@astryxdesign/core/VStack";
import { Brand } from "@/components/site/brand";
import type { SiteLang } from "@/lib/site/copy";
import { href } from "@/lib/site/nav";
import { WELCOME_CHOICES, welcomeCopy } from "@/lib/site/welcome";
import {
  SiteButton,
  SiteButtonLink,
  SiteHeading,
  SiteLink,
  SiteRadioInput,
  SiteText,
} from "@/src/site-primitives";

export function WelcomePage({
  lang,
  ready,
}: {
  lang: SiteLang;
  ready: boolean;
}) {
  const c = welcomeCopy[lang];
  return (
    <VStack className="site welcome">
      <header className="welcome-bar">
        <Brand label="MellodifAI" />
        <SiteText className="welcome-avatar" aria-hidden="true">
          ♪
        </SiteText>
      </header>
      <main
        id="main"
        className="welcome-main"
        data-section={ready ? "ready" : "question"}
      >
        {ready ? (
          <>
            <SiteHeading justify="center" level={1}>
              {c.ready}
              <SiteText data-welcome-name="true" />
            </SiteHeading>
            <SiteText as="p" justify="center">
              {c.detail}
            </SiteText>
            <SiteButtonLink
              href={href("start")}
              label={c.start}
              variant="primary"
            />
            <aside className="welcome-card">
              <SiteLink href={href("desktop")}>{c.desktop}</SiteLink>
              <SiteText as="p" justify="center">
                {c.desktopDetail}
              </SiteText>
            </aside>
          </>
        ) : (
          <>
            <SiteText as="p" justify="center">
              {c.intro}
            </SiteText>
            <SiteHeading justify="center" level={1} id="question">
              {c.question}
            </SiteHeading>
            <form method="post" action="/welcome">
              <fieldset aria-labelledby="question" className="welcome-choices">
                {WELCOME_CHOICES.map((choice) => (
                  <SiteText as="label" color="inherit" key={choice.id}>
                    <SiteRadioInput
                      name="answer"
                      value={choice.id}
                      required
                      data-choice={choice.id}
                    />
                    <SiteText aria-hidden="true">{choice.icon}</SiteText>{" "}
                    {choice[lang]}
                  </SiteText>
                ))}
              </fieldset>
              <SiteText
                as="p"
                justify="center"
                role="status"
                className="welcome-status"
                data-welcome-status="true"
              ></SiteText>
              <nav className="welcome-actions" aria-label={c.intro}>
                <SiteLink href="/settings">← {c.back}</SiteLink>
                <noscript>
                  <SiteButton type="submit" label={c.next} />
                </noscript>
                <SiteButton
                  label={c.next}
                  variant="primary"
                  className="welcome-submit"
                  type="submit"
                  disabled
                >
                  {c.next} <Kbd keys="enter" />
                </SiteButton>
              </nav>
            </form>
            <VStack
              as="section"
              className="welcome-examples"
              data-section="examples"
            >
              <SiteHeading justify="center" level={2}>
                {c.examples}
              </SiteHeading>
              <ul>
                {c.edits.map((edit) => (
                  <li key={edit}>{edit}</li>
                ))}
              </ul>
            </VStack>
          </>
        )}
      </main>
    </VStack>
  );
}
