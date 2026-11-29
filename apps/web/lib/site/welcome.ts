export const WELCOME_CHOICES = [
  { id: "song", icon: "♫", en: "Write a song", it: "Scrivere un brano" },
  { id: "lyrics", icon: "✎", en: "Shape lyrics", it: "Lavorare sul testo" },
  { id: "voice", icon: "◉", en: "Try a voice", it: "Provare una voce" },
  { id: "remake", icon: "↻", en: "Rework a track", it: "Rifare un brano" },
  { id: "cover", icon: "◇", en: "Design a cover", it: "Creare una copertina" },
  { id: "video", icon: "▷", en: "Make a video", it: "Creare un video" },
  { id: "language", icon: "◎", en: "Change language", it: "Cambiare lingua" },
  {
    id: "explore",
    icon: "✧",
    en: "Explore the studio",
    it: "Esplorare lo studio",
  },
] as const;

export function welcomeChoice(id: unknown) {
  return WELCOME_CHOICES.find((choice) => choice.id === id);
}

export const welcomeCopy = {
  en: {
    intro: "Your first session",
    question: "What would you like to make?",
    back: "Back",
    next: "Continue",
    examples: "Example song edits",
    edits: [
      "Give the chorus a second voice",
      "Turn the piano into synths",
      "Slow the last verse",
      "Write a brighter bridge",
      "Sing the hook in Italian",
      "Strip the intro to bass",
    ],
    ready: "Your studio is ready",
    start: "Open the studio",
    detail: "Start with a song idea and shape it as you go.",
    desktop: "Explore the desktop app",
    desktopDetail: "See Windows setup options.",
    settings: "Your first session",
    error: "Your choice could not be saved. Please try again.",
  },
  it: {
    intro: "La tua prima sessione",
    question: "Cosa vorresti creare?",
    back: "Indietro",
    next: "Continua",
    examples: "Esempi di modifiche musicali",
    edits: [
      "Aggiungi una seconda voce al ritornello",
      "Sostituisci il piano con i synth",
      "Rallenta l’ultima strofa",
      "Scrivi un ponte più luminoso",
      "Canta il ritornello in italiano",
      "Apri il brano con il solo basso",
    ],
    ready: "Il tuo studio è pronto",
    start: "Apri lo studio",
    detail: "Parti da un’idea musicale e sviluppala una nota alla volta.",
    desktop: "Scopri l’app desktop",
    desktopDetail: "Consulta le opzioni per Windows.",
    settings: "La tua prima sessione",
    error: "Non è stato possibile salvare la scelta. Riprova.",
  },
} as const;
