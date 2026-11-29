import type { SiteLang } from "@/lib/site/copy";
import { SiteText } from "@/src/site-primitives";

type Step = "transcribe" | "align" | "rewrite" | "sing" | "mix";
const names = {
  en: {
    transcribe: "Transcribe",
    align: "Align words",
    rewrite: "Rewrite",
    sing: "Synthesize voice",
    mix: "Mix",
  },
  it: {
    transcribe: "Trascrizione",
    align: "Allineamento parole",
    rewrite: "Riscrittura",
    sing: "Sintesi vocale",
    mix: "Missaggio",
  },
};
const order: Step[] = ["transcribe", "align", "rewrite", "sing", "mix"];

export function JobSteps({
  lang,
  durations,
}: {
  lang: SiteLang;
  durations: Record<Step, number>;
}) {
  return (
    <ol className="example-steps">
      {order.map((step) => (
        <li key={step}>
          <strong>{names[lang][step]}</strong>
          <SiteText>
            {step === "transcribe"
              ? lang === "it"
                ? "Saltata (testo fornito)"
                : "Skipped (lyrics supplied)"
              : lang === "it"
                ? "Completato"
                : "Completed"}
          </SiteText>
          <time dateTime={`PT${durations[step] / 1000}S`}>
            {durations[step]} ms
          </time>
        </li>
      ))}
    </ol>
  );
}
