---
slug: lyric-video
order: 4
group: production
icon: play
title: Render a lyric video
title_it: Crea un video del testo
summary: Style an audio-reactive lyric video in Video Studio across 16:9 or 9:16 formats, preview live with your track, and render 1080p or 4K exports.
summary_it: Configura un video del testo reattivo all'audio in Video Studio in 16:9 o 9:16, guarda l'anteprima dal vivo con il brano ed esporta in 1080p o 4K.
readTime: 3 min
heroCover: /site/recipes/club-tempo-lift/cover.jpg
heroAlt: Live preview of a widescreen lyric video with synchronized captions
heroAlt_it: Anteprima dal vivo di un video del testo panoramico con strofe sincronizzate
---

## Open Video Studio from any song

Any song whose chosen take has finished audio can open the Video Studio modal from its song card, details panel, or the Create panel's Video card.

1. Pick the output aspect ratio above the preview stage: `16:9` (wide for YouTube) or `9:16` (tall for vertical clips).
2. Choose `1080p` or `4K` quality depending on where you plan to publish.
3. Press Play under the preview canvas to hear the track while the visualizer reacts live to the audio frequency tap.

## Customize preset, style, text, and effects

The left panel holds four focused tabs so you can shape the look without leaving the live preview.

:::cards
- Preset tab | Start from a ready visual layout and color palette tuned for contrast behind lyric lines.
- Style tab | Tune background artwork, surface motion, and bar or spectrum density.
- Text tab | Adjust lyric typography, line positioning, and active karaoke highlight behavior.
- Effects tab | Add subtle grain, glow, or reactive motion that stays legible on small phone screens.
:::

:::clip club-tempo-lift

## Start the render and verify QA

When the preview looks right, click Render at the bottom right of Video Studio. The button tracks queue position and render percentage live, even if you close the modal or reload the page.

- Once complete, use the download link next to the Render button to grab the finished MP4 for that aspect ratio.
- Before publishing to YouTube, MellodifAI records a render QA check. If a render fails QA, publishing stays blocked until you run a clean new render.

```bash label="Trigger a video render via the CLI"
mellodifai video <version_id>
```

```bash label="Approve the finished video render via the CLI"
mellodifai approve-video <version_id>
```
