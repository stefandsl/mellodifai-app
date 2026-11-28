---
slug: remake-from-youtube
order: 1
group: fundamentals
featured: true
icon: spark
title: Remake a song from YouTube
title_it: Rifai una canzone da YouTube
summary: Paste a YouTube link in Create, review the four analysis stages, tune line syllables and jury notes, and accept your remake into the studio.
summary_it: Incolla un link YouTube in Crea, segui le quattro fasi di analisi, rifinisci sillabe e note della giuria e accetta il rifacimento in studio.
readTime: 4 min
heroCover: /site/recipes/synthwave-chorus-cut/cover.jpg
heroAlt: Waveform and chorus structure preview for a YouTube song remake
heroAlt_it: Anteprima della forma d'onda e della struttura del ritornello per un rifacimento da YouTube
---

## Start a remake from a YouTube link

Open `/create` in the studio and expand the Remake card. The studio accepts standard YouTube watch and short links, extracts the song structure, and drafts fresh lyrics in your chosen language while keeping the musical pacing.

1. Paste a public YouTube link into the URL input and confirm the target language from the language selector.
2. Optionally pick a regional flavor from the country menu when you want idioms and phrasing tuned for a specific audience.
3. Press Start to queue the remake job. You can follow progress or cancel at any point while the worker runs.

```bash label="Start a remake from the CLI"
mellodifai remake "https://www.youtube.com/watch?v=VIDEO_ID" --lang en
```

## Follow the four analysis stages

Every remake moves through four visible stages in the Remake card progress bar: `ingest`, `analyse`, `rewrite`, and `review`. While a job is queued, the studio shows your queue position and updates automatically without reloading.

:::cards
- Tempo and meter | Detects BPM, time signature (beats per bar), and full track duration before writing a single line.
- Musical key | Estimates tonic and major or minor mode so the generated arrangement matches the feel of the source.
- Vocal profile | Labels lead vocals as female, male, mixed, or none alongside mood and genre tags.
- Section map | Splits the arrangement into verses, pre-chorus, chorus, and bridge so each part keeps its count.
- Originality check | Flags lines that stay too close to the source wording so you can rewrite them before accepting.
- Syllable meter | Compares each rewritten line against the target syllable range (`max/target`) to prevent rushed singing.
- Jury review | Scores the draft across quality criteria with a 0.70 pass mark and highlights must-fix objections.
- Section regen | Regenerates a single section when you accept a jury objection without discarding the rest of the song.
- Studio handoff | Accepting loads the approved title, style tags, and lyrics straight into the Create form for generation.
:::

## Edit lines and resolve jury notes

When the remake reaches the `review` stage, click any lyric line to edit it inline. Pressing Enter saves the line and runs a fresh originality and syllable check; pressing Escape restores the previous text.

- Look for the warning badge next to a line when its syllable count exceeds the target range.
- Expand the Jury notes section to read line-specific feedback and click Accept on an objection to regenerate only that section.
- Check the style tags and title fields before accepting so your first generated takes start close to the genre you want.

:::clip synthwave-chorus-cut

## Accept and generate takes

Once all blockers are cleared, click Accept in the Remake card. The studio copies the title, style tags, and lyrics into `/create`, where you choose your engine and generate takes.

```bash label="Watch remake progress in the terminal"
mellodifai remake-status <remake_id> --watch
```

```prompt label="Style tags starting point for a synth remake"
uplifting synthpop, crisp snare, warm analog bass, bright chorus vocals, 118 BPM
```
