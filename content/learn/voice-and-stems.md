---
slug: voice-and-stems
order: 3
group: fundamentals
icon: volume
title: Shape voice and split stems
title_it: Modella la voce e separa gli stem
summary: Guide the singer with audio references and vocal gender options in Create, then isolate vocals, drums, bass, and instruments in the stems mixer.
summary_it: Guida la voce con riferimenti audio e opzioni vocali in Crea, poi isola voce, batteria, basso e strumenti nel mixer degli stem.
readTime: 4 min
heroCover: /site/recipes/acoustic-voice-swap/cover.jpg
heroAlt: Cover art for Acoustic voice swap
heroAlt_it: Copertina di Cover acustica nuova voce
---

## Give the singer a reference

In **Create**, open **Audio**. The available modes depend on your engine.

1. Choose **Reference**, **Cover** or **Extend**. Select **Upload** for a local file or **From library** for an existing recording.
2. Use **Transcribe into lyrics** if you want to start the lyrics box with words from the recording.
3. In **More options**, set **Vocal gender** to **Male** or **Female** when available.
4. Adjust **Style influence** and **Weirdness** on supported engines. On a local engine, set **Seed** to **Fixed** and reuse the same value to compare changes.

```prompt label="Clear vocal direction in the Styles field"
intimate acoustic folk, close-mic female vocal, gentle fingerpicked guitar, warm room reverb, minimal percussion
```

:::clip acoustic-voice-swap

## Listen to the separated tracks

Open the stems view for a finished song. Select **Separate the tracks**. While the job runs, expand **Technical details** to read its progress.

1. Press the triangular play icon to start the mix.
2. On the **Vocals** row, press the S button to hear the voice alone or the M button to hear the backing.
3. Select **All tracks** to restore the four tracks to the mix.

:::cards
- Single track | Use the download control on the row for the instrument or vocal you want as an MP3.
- All four files | Select **Download all (ZIP)** to package the separated tracks in one archive.
:::

## Start a new take with a stem

Download the individual track. In **Create**, open **Audio**, choose **Cover** or **Reference**, then use **Upload** to select that MP3.

```bash label="List songs in your workspace from the CLI"
mellodifai songs --json
```
