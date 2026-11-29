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
heroAlt: Cover art for Phonetic chorus twin
heroAlt_it: Copertina di Ritornello a rima gemella
---

## Find the phrase

Open the song in the audio editor and select **Rewrite a part**. Under **Version to rewrite**, choose the version you want to edit.

1. Drag across the waveform or enter the boundaries in **From** and **To**.
2. Press **Play the part**. Listen for the first and last syllables you want to replace.
3. Keep the range between 10 and 30 seconds and within half the length of the song.

:::cards
- Timed lyrics | Lines sung during the selection are highlighted when timing is available.
- Manual selection | Select or deselect individual lines to include a pickup or remove a line outside the phrase.
:::

## Write the replacement

Edit **Lyrics of the part**. Keep the stressed syllables near the same beats so the new words fit the phrase. Use **Undo the changes** to refill the box from the selected lines.

```prompt label="Four-line chorus swap preserving syllable count"
We left the station in the pouring rain,
Two coffee cups and half a melody,
Now every streetlight hums that old refrain,
And brings the chorus back to you and me.
```

:::clip phonetic-chorus-twin

## Compare the alternatives

1. Under **Engine**, choose an available engine. The cloud option displays its credit cost.
2. Press **Recreate the part**. Review the engine and cost, then confirm with **Recreate the part**.
3. When **Alternatives** appears, listen to **Original** and each replacement in context.
4. Press **Keep this one** on your preferred version. Use **Discard all** to discard the alternatives.

```bash label="Check a running studio job status"
mellodifai status <job_id> --watch
```
