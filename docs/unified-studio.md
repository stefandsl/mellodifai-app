# Production studio

**Regia** (Studio in English) opens at `/studio`. Use it to compare takes, review individual lines and shots, and prepare a release. The library remains the source of truth for native projects and jobs. Items from the private local catalog stay on the desktop.

## Working in the studio

1. Choose a song family and a version. **Needs review** filters across families. Press **Ctrl+K** or use the magnifier to search by title, locale or family. The version ID is reflected in the local URL.
2. Listen before choosing. Switching takes retains the playback time. Use the waveform, chorus shortcut, synced text or a shot to move through a recording. **Captions** uses the timing of the current take.
3. Check technical measurements. A recommendation requires a single passing take and a measured failure on each alternative. Targets are −15 to −13 LUFS, at most −1 dBTP and, when available, at most 0.5 s of duration difference. These checks say nothing about artistic quality.
4. Save voice, on-screen text and shot notes separately. For line samples, A is the original. Resolve open notes and shot questions before signing off on an edit. Languages other than English, Italian, Romanian and Russian require a recorded native reviewer. Changing the selected take clears the signoff and reviewer.
5. The release sheet stores a proposed title, playlist, date, time and rights information for each take. Dates use the audience time zone when provided. An upload record describes visibility at upload time. Check the publishing service for current visibility.
6. In **Channel results**, filter full videos and Shorts independently. Use a row to start a new idea with its measured context. Blank metrics represent missing data.

**New idea** and **New version** save local drafts. Approve the lyrics, choose a recording and its source licence, then use **Import to Library**. The app uses its existing `song_import` action for WAV, FLAC or MP3 within the library limit. An existing project can also be linked. If the import is interrupted, check the library before repeating it. Library projects keep their regular controls for generation, approved spending and publishing. Desktop installations may disable those features.

Local reviews, saved preferences, suggested costs, planned dates and edit approvals never submit a publication, authorize spending or start generation. A local render has a separate button. Film notes and line corrections are instructions for an editor. The original masters remain untouched.

## Import an existing library

Use a source checkout with workspace dependencies, the [native desktop stack](windows-app.md) and its local owner configured. Put the manifest, original media and data root outside the checkout. Use a private local volume with hard-link support. All paths in this example are fictitious.

```json
{
  "schema": 1,
  "families": [{
    "id": "evening",
    "title": "Evening shift",
    "concept": "An original song about closing the shop",
    "editions": [{
      "id": "evening-en",
      "title": "One last light",
      "locale": "en-GB",
      "timeZone": "Europe/London",
      "recordings": [{
        "id": "a",
        "title": "A",
        "video": "D:/music/shift/master.mp4",
        "captions": "D:/music/shift/lyrics.srt"
      }]
    }]
  }]
}
```

From the repository root in PowerShell, point `MELLODIFAI_ROOT` at the same data directory used by the local desktop app. Set `MDF_FFMPEG` and `MDF_FFPROBE` to the full executable paths if the correct versions are absent from PATH.

```powershell
$env:MELLODIFAI_ROOT = 'D:\studio-data'
pnpm --dir apps/web exec node --import tsx scripts/production/import.ts 'D:\music\studio.private.json'
```

Refresh Regia after a successful import. The desktop launcher opens the studio when it finds a catalog. The importer replaces the catalog atomically after validation. A failed import leaves the previous catalog in place. Keep IDs stable across imports. Changes to source material flag the affected edition for review. Review revisions stay on disk.

The [manifest schema](../apps/web/scripts/production/manifest.ts) lists all options. Use absolute local paths. Every edition needs a unique ID, including across families. Recording IDs are unique within each edition.

- An edition may include `lyrics` and `style` text files, a `credits` string, `region`, `template`, `timeZone`, and `samples`. Each sample has a zero-based `index` into the first recording's lines and an ordered `files` array with the original first.
- Each recording requires `video` or `audio`. It may add `cover`, `short`, `releaseTitle`, `beats` with a duration in seconds and a verified `uploadLog` with `privacyStatus` and `uploadedAt`. Match the log to the exact recording before including it.
- Supply either SRT `captions` or a `timing` JSON array with `text`, optional `section` and `words` entries containing `w`, `start` and `end` in seconds. Word-order reversals are flagged for listening.
- The optional top-level `weekly` file contains `date` and `rows`. Each row has `id`, `kind` (`long` or `short`), `title` and optional `lang`, `week`, `pct` and `subs`. An edition's `resultId` may refer to a matching row.
- A `film` recording uses a [shot board](../apps/web/scripts/production/film.ts) with `board` and `root`. The root contains the board's stills and alternate clips.

## Scene sheets

Word timing automatically produces an initial scene per line and a word index in `studio/stories/<digest>/`. A recording with word timing alone uses the draft for review. To make a draft before catalog import, supply the song length in seconds.

```powershell
pnpm --dir apps/web exec node --import tsx scripts/production/draft.ts 'D:\music\shift\lines.json' 195.4
```

Copy `draft.json` to a new private file before editing. `anchors.json` maps the stable line and word IDs. The copy button in **Scenes** also exports the active sheet as JSON without paths. Give each card a unique `id`, `label`, `start` and `end`. Add `direction` as needed. A caption uses a matching `lineId` and `wordId` pair. Unanchored title cards can omit both. Keep cards in time order within the recording. The importer rejects invalid times, unknown anchors, duplicate IDs and extra keys.

Set `story` on a word-timed recording to review the edited file. Custom sheets are independent of film boards and the original motion template. Changing text can invalidate its anchors. Reconcile the sheet against the new index before reimporting.

## Optional local motion renderer

Use an existing, trusted Canvas project. This repository includes the adapter and worker. The template source, fonts, stickers, audio and language-specific scripts remain separate. A `motion` object supplies `root` and a two-letter uppercase `language` directory with an optional take number. Supply the matching master `video`, `audio` and `timing`. Set `REMOTION_BROWSER` to the installed Chrome headless shell if necessary.

The adapter expects `motore/index.html`, its [permitted local dependencies](../apps/worker/src/studio/canvas.ts), and the language directory. It hashes inputs, checks the audio and timing against that directory, makes card thumbnails and compares ten fixed frames to the supplied master using SSIM at 960 × 540. The worker rechecks hashes and permits only registered template requests in the browser.

On an idle desktop worker, **Scenes** can request a 12-second 960 × 540 preview. **Release** can request a separate 3840 × 2160 master after edit approval and confirmation. Output is H.264 and AAC at 30 fps. A running render can be cancelled. There is one outstanding request per PC. The worker preserves the default 5 GiB desktop reserve with an additional 64 MiB buffer. It checks an estimate for the new file before starting and rechecks free space while encoding. By default, completed copies stay in `studio/renders/`.

To store large masters on a second volume, create a private local folder and set `MELLODIFAI_STUDIO_MASTERS` to its absolute path for both desktop processes. Restart the app and worker together. The destination must support hard links. Previews and job metadata remain under `studio/renders/`. When using a separate output volume the worker preserves 1 GiB and a 64 MiB buffer there, while keeping the full desktop reserve on the data volume. Using a different directory on the same drive still requires the full desktop reserve. The release screen shows estimated size and usable space above the reserve. Keep the path stable and include it in private backups.

## Data boundary and verification

- The private catalog, analysis cache, immutable owner reviews and renders live under `MELLODIFAI_ROOT/studio`. Include that directory, the original inputs and the manifest in private backups. Keep all of them outside Git.
- Only a signed-in local desktop owner with the administrator role can open the private catalog. Other signed-in users see only their regular library projects. Private media uses indexed IDs, metadata checks, byte ranges and same-origin responses. The browser never supplies a filesystem path.
- Concurrent writes use immutable revision files. If a second window reports a conflict, copy any unsaved text, reload and review the current decision before saving again.
- Unit checks cover input validation, anchors, release drafts, access, ranged playback, concurrent saves, job ownership, cancellation and partial files. Run `pnpm lint`, `pnpm typecheck`, `pnpm --dir apps/web exec tsc --noEmit` and the web and worker test suites. For a desktop smoke test, open a real catalog, switch takes while playing, check synced captions, seek to a shot, generate a preview and confirm a signed-out request cannot read its media.
