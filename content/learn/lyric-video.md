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
heroAlt: Cover art for Club tempo lift
heroAlt_it: Copertina di Rilancio da club
---

## Preview a finished song

Open **Video Studio** for a song with a finished audio take. The setup view in the creation form lets you save a look for a future song.

1. In **Format**, choose "16:9" for widescreen or **9:16 Shorts** for a vertical video.
2. Set **Quality** to 1080p or 4K.
3. Use **Play the song** to hear the take as you watch the preview.

## Build the look

:::cards
- **Presets** | Try **Spectrum** for bars that move up from the bottom.
- **Style** | Choose a background and change the primary and secondary colours.
- **Text** | Use **Add text layer** to place your own text over the image.
- **Effects** | Try **Film grain** and adjust the intensity while you watch the preview.
:::

:::clip club-tempo-lift

## Export the video

Select **Render video (MP4)** in the song's studio. Follow the queue position and render progress. Once the file is ready, use the download link for the selected format. Review the finished video before approving it for publication.

```bash label="Trigger a video render via the CLI"
mellodifai video <song_id>
```

```bash label="Approve the finished video render via the CLI"
mellodifai approve-video <song_id>
```
