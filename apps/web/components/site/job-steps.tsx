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
  steps,
}: {
  lang: SiteLang;
  steps: Record<Step, { state: "completed" | "skipped"; ms: number }>;
}) {
  return (
    <ol className="example-steps">
      {order.map((step) => (
        <li key={step}>
          <strong>{names[lang][step]}</strong>
          <SiteText>
            {steps[step].state === "skipped"
              ? lang === "it"
                ? "Saltata (testo fornito)"
                : "Skipped (lyrics supplied)"
              : lang === "it"
                ? "Completato"
                : "Completed"}
          </SiteText>
          <time dateTime={`PT${steps[step].ms / 1000}S`}>
            {steps[step].ms} ms
          </time>
        </li>
      ))}
    </ol>
  );
}
