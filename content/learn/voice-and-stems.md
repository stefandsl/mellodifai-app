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
heroAlt: Four-track stems mixer showing vocals, drums, bass, and other layers
heroAlt_it: Mixer a quattro tracce con voce, batteria, basso e altri strumenti
---

## Guide the vocal delivery in Create

In `/create`, open the Audio card and More options card to steer how the track is sung before you generate takes.

1. In the Audio card, choose `reference`, `cover`, or `extend`, then upload a local audio file or pick an existing clip from your library.
2. If you want to start from the words of an uploaded recording, click Transcribe in the Audio card to pull the lyrics directly into the Lyrics box.
3. Open More options and set Vocal gender to Male or Female (or clear it to let the engine decide).
4. Adjust Style influence and Weirdness sliders for cloud engines, or lock a Fixed seed on local engines when iterating on vocal phrasing.

```prompt label="Clear vocal direction in the Styles field"
intimate acoustic folk, close-mic female vocal, gentle fingerpicked guitar, warm room reverb, minimal percussion
```

:::clip acoustic-voice-swap

## Separate a song into four stems

Open `/stems/[id]` from any finished song card or details panel to run stem separation. The worker splits the chosen take into four aligned tracks: vocals, drums, bass, and other instruments.

1. Click Start separation and follow the progress bar and expandable job log while the worker runs.
2. Once finished, press the main Play button to hear all four stems synchronized on one master clock.
3. Click `S` (Solo) on Vocals to inspect pronunciation and timing on their own, or click `M` (Mute) on Vocals to audition a clean backing track.
4. Press a stem row's individual play button to toggle straight to that track, or click All to return to the full mix.

:::cards
- Per-stem MP3 export | Download any single track (Vocals, Drums, Bass, or Other) directly from its row button.
- Full ZIP archive | Click Download all to bundle all four separated MP3 files into one ZIP archive in the browser.
:::

## Reuse isolated audio in a new take

Because the Audio card in `/create` accepts library clips and uploaded audio files, you can download an isolated instrumental or vocal stem, trim it in `/editor/[id]`, and bring it back as a `cover` or `reference` source for a fresh vocal take.

```bash label="List songs in your workspace from the CLI"
mellodifai songs --json
```
