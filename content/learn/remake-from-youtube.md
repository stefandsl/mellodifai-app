---
slug: remake-from-youtube
order: 1
group: fundamentals
featured: true
icon: spark
title: Remake a song from YouTube
title_it: Rifai una canzone da YouTube
summary: Turn a YouTube song into new lyrics, review the jury notes and queue your version.
summary_it: Parti da un video YouTube, rivedi i versi con la giuria e metti in coda il tuo brano.
readTime: 4 min
heroCover: /site/recipes/synthwave-chorus-cut/cover.jpg
heroAlt: Cover art for Synthwave chorus cut
heroAlt_it: Copertina di Ritornello synthwave
---

## Start a remake from a YouTube link

In **Create**, open **Remake from YouTube**. Use a video with sung lyrics, up to eight minutes long. The studio uses the original pacing and meaning to draft lyrics in the language you choose.

1. Paste the video address into **YouTube link**. Set **Lyrics language** to the language you want to sing in.
2. Use **Country** to adapt images and idioms for a particular audience, or leave **No country** selected.
3. Press **Analyse**. If another job is ahead of yours, the card shows your position in the queue.

## Follow the four analysis stages

The progress bar reads **Download**, **Analysis**, **Lyrics** and **Review**. Watch the active step for details, then use the results to check the draft against the source.

:::cards
- Tempo | Compare the detected beats per minute with the pulse of the original recording.
- Meter | Read the number of beats per bar alongside the duration of the source track.
- Musical key | Check the tonic and mode before you adjust the description of the new arrangement.
- Vocal profile | Read the detected vocal type alongside the mood and genre of the original song.
- Section map | Follow the lyrics one section at a time to see where a verse ends and the refrain begins.
- Originality | Look for flagged lines that still echo the source wording and give them a fresh phrasing.
- Syllable count | A warning shows the estimated maximum and the target as `max/target` beside the line.
- Jury feedback | Read the verdict and open the notes to see which lines the jury suggests changing.
- Section revision | Regenerate a section to try new wording while keeping the rest of the draft.
:::

## Edit lines and resolve jury notes

Select a lyric line to edit it. Enter saves the change and starts a check. Escape leaves the previous wording in place. Wait for the check to finish before accepting the result.

- Open **Jury notes** when the jury has feedback. Use **Accept** on a line objection to regenerate its section.
- Check flagged lines again after each edit. Lines too close to the source can block generation.
- Review **New title** and **Styles**. These fields describe the song you are about to generate.

:::clip synthwave-chorus-cut

## Generate the song

Press **Accept and generate** when the checks are clear. This queues generation immediately. Find the song in **Library**, or use **Open the song** on the confirmation card to open its project.

```bash label="Watch remake progress in the terminal"
mellodifai remake-status <remake_id> --watch
```

```prompt label="Style tags starting point for a synth remake"
uplifting synthpop, crisp snare, warm analog bass, bright chorus vocals, 118 BPM
```
