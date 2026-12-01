// Built-in structural VBP reference templates shipped with the worker so lyric drafting works
// on a fresh desktop install even when data\engine is empty (no MELLODIFAI_ENGINE_ROOT set).
// Format only: 80 sung lines across standard sections, zero em dashes.

export type ReferenceFileName = "lyrics.txt" | "title.txt" | "style.txt";

type ReferenceBundle = Record<ReferenceFileName, string>;

const IT_LYRICS = `[Intro]
Luci sul porto all'alba chiara
Il vento porta una melodia
Passi leggeri sulla banchina
Un nuovo giorno comincia adesso

[Verse 1]
Apro la finestra sul cielo blu
Il profumo del caffè sale piano
Le strade si svegliano una ad una
Tra le persiane filtra il sole
Metto in tasca la mia vecchia mappa
E scendo le scale senza fretta
Ogni angolo ha una storia breve
Che aspetta solo di essere detta
Il tram passa lento sul viale
Con un suono che conosco bene
Guardo avanti con il passo fermo
E lascio indietro tutte le pene

[Pre-Chorus]
Sento il ritmo crescere nel petto
Come un'onda che non vuole fermarsi
Ogni nota trova il suo posto
Mentre il cielo inizia a schiarirsi
Alzo lo sguardo oltre i tetti
Pronto a correre verso il domani

[Chorus]
Canta forte finché dura il giorno
Lascia che la musica riempia l'aria
Ogni passo ci riporta insieme
Sotto questa luce straordinaria
Non fermare il battito del cuore
Segui il suono fino all'orizzonte
Canta forte con tutta la voce
Siamo pronti a scrivere il presente
Oh oh, segui il tempo che sale
Oh oh, questa sera non cade

[Verse 2]
Nel pomeriggio il mare brilla
Le barche dondolano sul molo
Un chitarrista prova gli accordi
Seduto all'ombra sotto un pino
Raccogliamo le parole sparse
Come conchiglie lungo la riva
Ogni sorriso accende una scintilla
Che tiene questa fiamma viva
Le ombre si allungano sul muro
Quando il tramonto tinge l'acqua
Ma la canzone resta nell'aria
Come una promessa che non passa

[Pre-Chorus]
Sento il ritmo crescere nel petto
Come un'onda che non vuole fermarsi
Ogni nota trova il suo posto
Mentre il cielo inizia a colorarsi
Alzo lo sguardo verso le stelle
Pronto a correre verso il domani

[Chorus]
Canta forte finché dura il giorno
Lascia che la musica riempia l'aria
Ogni passo ci riporta insieme
Sotto questa luce straordinaria
Non fermare il battito del cuore
Segui il suono fino all'orizzonte
Canta forte con tutta la voce
Siamo pronti a scrivere il presente
Oh oh, segui il tempo che sale
Oh oh, questa sera non cade

[Bridge]
Quando il silenzio scende sulle piazze
Teniamo acceso questo ritornello
Anche lontano resta un filo d'oro
Che lega il nostro canto al cielo
Un respiro prima dell'ultimo giro
E ripartiamo ancora più in alto

[Chorus]
Canta forte finché dura il giorno
Lascia che la musica riempia l'aria
Ogni passo ci riporta insieme
Sotto questa luce straordinaria
Non fermare il battito del cuore
Segui il suono fino all'orizzonte
Canta forte con tutta la voce
Siamo pronti a scrivere il presente
Oh oh, segui il tempo che sale
Oh oh, questa sera non cade

[Outro]
Luci sul porto nella sera calma
Il vento tiene la nostra voce
Passi leggeri verso casa
La melodia resta con noi`;

const EN_LYRICS = `[Intro]
Harbor lights in the quiet morning
Salt air carries a steady beat
Easy footsteps along the seawall
A brand new chapter starts today

[Verse 1]
Open the shutters to the open sky
Warm coffee rising through the room
Empty avenues begin to wake
Golden shadows cross the floor
I fold a worn map into my coat
And take the wooden stairs below
Every doorway keeps a small refrain
Waiting softly to be heard
The morning tram hums down the hill
With a cadence I have always known
I lift my shoulders toward the breeze
And leave the heavy hours behind

[Pre-Chorus]
Feel the pulse climb through the chest
Like a tide that will not turn away
Every measure settles into place
As the clouds pull back to blue
Look across the shining rooftops
Ready now to meet the day

[Chorus]
Sing it loud while the daylight stays
Let the melody fill up the air
Every step brings us back together
Underneath the wide and open sky
Do not slow the rhythm in your heart
Follow every chord to the horizon
Sing it clear with all you have
We are ready for the road ahead
Oh oh, ride the rising tempo
Oh oh, keep the chorus burning

[Verse 2]
Afternoon light dances on the bay
Wooden boats rock beside the pier
A street guitar tests a warm refrain
Underneath the cedar shade
We gather stray lines from the wind
Like bright pebbles on the shore
Every smile strikes a gentle spark
Keeping all the embers warm
Long shadows stretch across the stone
When sunset turns the water gold
Still the refrain lingers in the air
Like a promise built to hold

[Pre-Chorus]
Feel the pulse climb through the chest
Like a tide that will not turn away
Every measure settles into place
As the evening paints the sky
Look across the glowing rooftops
Ready now to meet the night

[Chorus]
Sing it loud while the daylight stays
Let the melody fill up the air
Every step brings us back together
Underneath the wide and open sky
Do not slow the rhythm in your heart
Follow every chord to the horizon
Sing it clear with all you have
We are ready for the road ahead
Oh oh, ride the rising tempo
Oh oh, keep the chorus burning

[Bridge]
When quiet settles on the square
We keep this chorus shining bright
Even from miles away a golden thread
Holds every voice against the dark
One deep breath before the final turn
Then we lift the hook once more

[Chorus]
Sing it loud while the daylight stays
Let the melody fill up the air
Every step brings us back together
Underneath the wide and open sky
Do not slow the rhythm in your heart
Follow every chord to the horizon
Sing it clear with all you have
We are ready for the road ahead
Oh oh, ride the rising tempo
Oh oh, keep the chorus burning

[Outro]
Harbor lights in the gentle evening
Salt air holds our closing line
Easy footsteps heading home
The melody stays with us now`;

const IT_BUNDLE: ReferenceBundle = {
  "lyrics.txt": IT_LYRICS,
  "title.txt": "Luci sul porto",
  "style.txt":
    "Upbeat Italian pop, warm acoustic guitar, crisp drums, bright synth hook, clear melodic vocals, 118 BPM",
};

const EN_BUNDLE: ReferenceBundle = {
  "lyrics.txt": EN_LYRICS,
  "title.txt": "Harbor Lights",
  "style.txt":
    "Upbeat indie pop, warm acoustic guitar, crisp drums, bright synth hook, clear melodic vocals, 118 BPM",
};

const BUNDLES: Record<string, ReferenceBundle> = {
  it: IT_BUNDLE,
  en: EN_BUNDLE,
};

export function defaultReferenceFile(
  lang: string,
  name: ReferenceFileName,
): string {
  const bundle = BUNDLES[lang] ?? IT_BUNDLE;
  return bundle[name];
}
