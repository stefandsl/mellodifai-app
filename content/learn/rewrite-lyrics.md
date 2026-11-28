---
slug: rewrite-lyrics
order: 2
group: fundamentals
icon: sliders
title: Rewrite lyrics in place
title_it: Riscrivi il testo sul posto
summary: Select a time range on the waveform in the audio editor, edit only the highlighted lines, and audition alternatives in context before keeping a take.
summary_it: Seleziona un intervallo sulla forma d'onda nell'editor audio, modifica solo i versi evidenziati e ascolta le alternative nel contesto prima di confermare.
readTime: 4 min
heroCover: /site/recipes/phonetic-chorus-twin/cover.jpg
heroAlt: Section waveform selector and timed lyrics lines in the audio editor
heroAlt_it: Selettore della forma d'onda e versi sincronizzati nell'editor audio
---

## Pick the take and mark the section

Open any generated song in `/editor/[id]` and switch to the Rewrite panel. If the song has multiple takes, click the take chip you want to patch before setting a range.

1. Drag the start and end handles on the waveform, or type exact timestamps into the `From` and `To` clock fields.
2. Press Play part to verify the boundaries cover the exact phrase you want to replace.
3. Keep the selection inside the allowed section limits: at least the minimum clip length and no longer than half the total track duration.

:::cards
- Timed line highlight | When word timing is present, moving the waveform handles automatically lights up the sung lines inside that window.
- Manual line toggle | Click any line in the lyrics list to include or exclude it from the section box if a pickup word sits near the edge.
:::

## Edit the lyrics and keep the rhythm

The highlighted lines populate the editable part text box automatically until you start typing. Match the syllable count and vowel stress of the original lines so the singer stays locked to the beat.

```prompt label="Four-line chorus swap preserving syllable count"
We left the station in the pouring rain,
Two coffee cups and half a melody,
Now every streetlight hums that old refrain,
And brings the chorus back to you and me.
```

- Use the Reset button in the part panel header if you want to pull the currently highlighted original lines back into the editor.
- Keep punctuation clear; commas and line breaks help the vocal engine breathe naturally between phrases.

:::clip phonetic-chorus-twin

## Choose an engine and generate alternatives

Under the lyrics editor, choose between the cloud replace engine (which displays the exact credit cost before confirmation) or the local `ace-step` engine when your local worker is online and supports the song language.

1. Click Create to review the confirmation summary and submit the section edit job.
2. Wait for the progress bar to finish; the panel polls the open edit automatically while the worker generates alternatives.
3. Play the original and each alternative back to back. Audition playback includes a short pre-roll and post-roll around your edited window so you can hear the splice seams clearly.
4. Click Keep on the alternative you prefer, or Discard to leave the original take untouched.

```bash label="Check a running studio job status"
mellodifai status <job_id> --watch
```
