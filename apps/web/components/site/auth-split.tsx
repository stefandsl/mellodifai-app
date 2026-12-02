import { VStack } from "@astryxdesign/core/VStack";
import Image from "next/image";
import { LoginForm } from "@/components/login-form";
import type { SiteLang } from "@/lib/site/copy";
import { href, ROUTES } from "@/lib/site/nav";
import {
  SiteButton,
  SiteHeading,
  SiteLink,
  SiteText,
} from "@/src/site-primitives";
import { Brand } from "./brand";

export type AuthPage = "login" | "signup" | "signup-open";
const DEMOS = {
  en: [
    ["Duet", "Give the last chorus a second voice."],
    ["Midnight", "Slow the drums and bring the bass forward."],
    ["Unplugged", "Trade the synths for a fingerpicked guitar."],
  ],
  it: [
    ["Duetto", "Aggiungi una seconda voce al ritornello finale."],
    ["Notturno", "Rallenta la batteria e porta avanti il basso."],
    ["Acustica", "Sostituisci i synth con una chitarra arpeggiata."],
  ],
} as const;
export const TITLES = {
  en: { login: "Sign in to the studio", signup: "Join the studio" },
  it: { login: "Accedi allo studio", signup: "Entra nello studio" },
};
export function AuthSplit({
  page,
  lang,
  covers,
}: {
  page: AuthPage;
  lang: SiteLang;
  covers: string[];
}) {
  const login = page === "login";
  const closed = page === "signup";
  const it = lang === "it";
  const demos = DEMOS[lang];
  return (
    <main className="auth-split site" data-mode={page}>
      <header className="auth-mobile-brand" data-ref-section="0">
        <Brand label={it ? "Home di MellodifAI" : "MellodifAI home"} />
      </header>
      <aside
        className="auth-demo"
        data-ref-section="1"
        aria-label={it ? "Esempi musicali" : "Song edit examples"}
      >
        <VStack
          className="auth-fan"
          data-ref-grid
          data-ref-grid-widths="1024,1440"
          aria-hidden="true"
        >
          {covers.map((src) => (
            <Image
              unoptimized
              key={src}
              alt=""
              src={src}
              width="150"
              height="238"
            />
          ))}
        </VStack>
        <VStack className="auth-composer">
          <SiteText as="p" color="inherit" aria-hidden="true" data-typing>
            {demos[0][1]}
          </SiteText>
          <SiteText as="p" color="inherit" className="auth-sr" data-description>
            {demos[0][1]}
          </SiteText>
          <VStack className="auth-chips">
            {demos.map(([label, prompt], i) => (
              <SiteButton
                label={label}
                key={label}
                type="button"
                aria-pressed={i === 0}
                data-demo-prompt={prompt}
              >
                {label}
              </SiteButton>
            ))}
          </VStack>
        </VStack>
      </aside>
      <VStack
        as="section"
        className="auth-pane"
        data-ref-section="0"
        aria-labelledby="auth-title"
      >
        <VStack className="auth-column" data-ref-content>
          <Brand label={it ? "Home di MellodifAI" : "MellodifAI home"} />
          <SiteHeading level={1} id="auth-title">
            {TITLES[lang][login ? "login" : "signup"]}
          </SiteHeading>
          <SiteText as="p" color="inherit" data-auth-subtitle>
            {closed
              ? it
                ? "Le registrazioni sono chiuse. Se hai già un account, puoi accedere."
                : "Registration is closed. If you already have an account, you can sign in."
              : login
                ? it
                  ? "Accedi con il link o il codice ricevuto via email."
                  : "Use the link or code sent to your email."
                : it
                  ? "Richiedi un link via email. L’accesso dipende dalle impostazioni di questo studio."
                  : "Request an email link. Access depends on this studio’s registration settings."}
          </SiteText>
          <SiteText
            as="p"
            color="inherit"
            role="alert"
            data-auth-alert
          ></SiteText>
          {!closed && <LoginForm lang={lang} />}
          <footer className="auth-links">
            {(ROUTES.privacy.built || ROUTES.terms.built) && (
              <nav
                aria-label={it ? "Informazioni legali" : "Legal information"}
              >
                {ROUTES.privacy.built && (
                  <SiteLink href={href("privacy")}>Privacy</SiteLink>
                )}
                {ROUTES.privacy.built && ROUTES.terms.built && " / "}
                {ROUTES.terms.built && (
                  <SiteLink href={href("terms")}>
                    {it ? "Termini" : "Terms"}
                  </SiteLink>
                )}
              </nav>
            )}
            <SiteLink data-auth-switch href={login ? "/signup" : "/login"}>
              {login
                ? it
                  ? "Registrati"
                  : "Create an account"
                : it
                  ? "Accedi"
                  : "Sign in"}
            </SiteLink>
          </footer>
        </VStack>
      </VStack>
    </main>
  );
}
