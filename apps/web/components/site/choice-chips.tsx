import { Brand } from "@/components/site/brand";
import type { SiteLang } from "@/lib/site/copy";
import { href } from "@/lib/site/nav";
import { WELCOME_CHOICES, welcomeCopy } from "@/lib/site/welcome";
import { SiteButtonLink } from "@/src/site-primitives";

export function WelcomePage({
  lang,
  ready,
}: {
  lang: SiteLang;
  ready: boolean;
}) {
  const c = welcomeCopy[lang];
  return (
    <div className="site welcome">
      <header className="welcome-bar">
        <Brand label="MellodifAI" />
        <span className="welcome-avatar" aria-hidden="true">
          ♪
        </span>
      </header>
      <main
        id="main"
        className="welcome-main"
        data-section={ready ? "ready" : "question"}
      >
        {ready ? (
          <>
            <h1>
              {c.ready}
              <span data-welcome-name="true" />
            </h1>
            <p>{c.detail}</p>
            <SiteButtonLink
              href={href("start")}
              label={c.start}
              variant="primary"
            />
            <aside className="welcome-card">
              <a href={href("desktop")}>{c.desktop}</a>
              <p>{c.desktopDetail}</p>
            </aside>
          </>
        ) : (
          <>
            <p>{c.intro}</p>
            <h1 id="question">{c.question}</h1>
            <form method="post" action="/welcome">
              <fieldset aria-labelledby="question" className="welcome-choices">
                {WELCOME_CHOICES.map((choice) => (
                  <label key={choice.id}>
                    <input
                      type="radio"
                      name="answer"
                      value={choice.id}
                      required
                      data-choice={choice.id}
                    />
                    <span aria-hidden="true">{choice.icon}</span> {choice[lang]}
                  </label>
                ))}
              </fieldset>
              <p role="status" className="welcome-status"></p>
              <nav className="welcome-actions" aria-label={c.intro}>
                <a href="/settings">← {c.back}</a>
                <noscript>
                  <button type="submit">{c.next}</button>
                </noscript>
                <button className="welcome-submit" type="submit" disabled>
                  {c.next} <kbd>↵</kbd>
                </button>
              </nav>
            </form>
            <section className="welcome-examples" data-section="examples">
              <h2>{c.examples}</h2>
              <ul>
                {c.edits.map((edit) => (
                  <li key={edit}>{edit}</li>
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
