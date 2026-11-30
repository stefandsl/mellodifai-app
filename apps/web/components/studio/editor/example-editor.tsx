import { JobSteps } from "@/components/site/job-steps";
import type { SiteLang } from "@/lib/site/copy";
import type fixtures from "@/lib/site/editor-fixtures.json";
import { recipeStartHref } from "@/lib/site/nav";
import type { LoadedRecipe } from "@/lib/site/recipes";
import { SiteButtonLink, SiteHeading, SiteLink } from "@/src/site-primitives";

type ExampleProps = {
  recipe: LoadedRecipe;
  lang: SiteLang;
  fixture: (typeof fixtures)[keyof typeof fixtures];
};

function ExampleRewritePanel({ fixture, recipe, lang }: ExampleProps) {
  const it = lang === "it";
  const playOriginal = it
    ? "Ascolta la versione originale"
    : "Play original take";
  const original = fixture.words[fixture.words.length - 1].word;
  const dir = `/site/recipes/${recipe.fixture}/`;
  return (
    <section
      data-example-panel
      data-original={`${dir}source.mp3`}
      data-take={`${dir}rewrite.mp3`}
    >
      <SiteHeading level={2}>
        {it ? "Riscrivi una parola" : "Rewrite a word"}
      </SiteHeading>
      <p>
        {it
          ? "Seleziona la parola evidenziata per provare la sostituzione registrata."
          : "Select the highlighted word to try the recorded substitution."}
      </p>
      <p className="example-lyrics" lang="en">
        {fixture.words.map(({ word, start, end }, i) => (
          <span key={start} data-start={start} data-end={end}>
            {i === fixture.words.length - 1 ? (
              <button
                type="button"
                data-word
                data-before={original}
                aria-pressed="false"
              >
                {word}
              </button>
            ) : (
              word
            )}{" "}
          </span>
        ))}
      </p>
      <button
        type="button"
        data-replace
        data-after={fixture.replacement}
        disabled
      >
        {it ? "Sostituisci con" : "Replace with"}{" "}
        <span lang="en">{fixture.replacement}</span>
      </button>
      <button type="button" data-restore disabled>
        {it ? "Ripristina originale" : "Restore original"}
      </button>
      <p
        role="status"
        aria-live="polite"
        data-failed={it ? "Riproduzione non riuscita." : "Playback failed."}
        data-applied={
          it ? "Versione riscritta pronta." : "Rewritten take ready."
        }
        data-restored={
          it ? "Versione originale pronta." : "Original take ready."
        }
      ></p>
      <button type="button" data-play-original>
        {playOriginal}
      </button>
      <noscript>
        <a href={`${dir}source.mp3`}>{playOriginal}</a>
      </noscript>
      {/* biome-ignore lint/a11y/useMediaCaption: The adjacent timed transcript contains the complete vocal for the selected take. */}
      <audio
        hidden
        controls
        preload="none"
        aria-label={it ? "Ascolta la versione" : "Listen to the take"}
      />
    </section>
  );
}

export function ExampleAudioEditor(props: ExampleProps) {
  const { recipe, lang, fixture } = props;
  const it = lang === "it";
  return (
    <article className="example-editor">
      <SiteLink href={`/recipes/${recipe.slug}`}>
        {it ? "Torna alla ricetta" : "Back to recipe"}
      </SiteLink>
      <header>
        <p>
          {it
            ? "Esempio. Nessun credito utilizzato."
            : "Example. No credits used."}
        </p>
        <SiteHeading level={1}>{recipe.title[lang]}</SiteHeading>
        <p>{recipe.summary[lang]}</p>
      </header>
      <ExampleRewritePanel {...props} />
      <section>
        <SiteHeading level={2}>
          {it
            ? "Preparazione della registrazione"
            : "How the recording was made"}
        </SiteHeading>
        <JobSteps lang={lang} steps={fixture.steps} />
      </section>
      <SiteButtonLink
        href={`/signup?next=${encodeURIComponent(recipeStartHref(recipe.slug))}`}
        label={it ? "Crea la tua versione" : "Make it mine"}
        variant="primary"
      />
    </article>
  );
}
