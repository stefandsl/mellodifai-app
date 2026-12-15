# Regenerate vocals and music in a selected range

## Selection and storage

Use a half-open interval of integer sample frames on the editor's 48 kHz stereo clock. Frame zero is the start of the source take. Require 0 <= start < end <= decoded length. One frame includes both channels. Store the original take ID, selected frame bounds, selected lyric line indexes, edited lyrics and engine with the section edit. The source take pins the lyric revision. Round seconds once when importing beat, shot and line timings. Dragging a handle snaps to nearby measured beats or line boundaries. Selecting consecutive sung lines uses their first start and last end. Preserve instrumental gaps.

## Operations

The named remake_regenerate_section operation currently queues remake_rewrite for lyrics under revision control. Keep its contract. The audio operation extends section_edit_request, which already schedules replace_section, checks ownership and records alternatives. Expose the sample range through the versioned HTTP API and its CLI and MCP clients. Require an explicit accepted credit amount matching the current quote. A read-only quote has no provider side effects. Recheck engine capability at submission. Local requires a fresh worker heartbeat, a working ACE-Step rewrite installation, the caller's admin role and support for the song language. Cloud uses the existing replacement credit estimate and spend reservation. Never switch engine on failure.

## Audio

Expand the generation window on each side for musical context. Clamp it to the song and enforce provider window limits before accepting a quote. A short selection can use a wider provider window. Always crop the returned audio, including full-song responses, to the selected frames. Align the fade length to a subdivision of the beat when tempo is available. Both fades lie entirely inside the selected interval and shorten for small ranges. Decode the source once on the canonical clock. Copy the prefix and suffix and preserve exact frame count in a lossless master. Use a compressed file only for audition. Compare SHA-256 of decoded prefix and suffix separately and require a changed interior.

## History and studio

Show the waveform, lyric lines, sections and shot spans on a shared time ruler. Keep both handles and line selection operable from the keyboard. Announce the selection and job state. Extend the existing studio rewrite panel with an Astryx inspector. Offer manual lyrics and the existing lyric assist, then vocals and music, engine, quote and confirmation. Picture and motion graphics belong to subsequent slices.

Audition the same interval from the source and each alternative. Picking an alternative creates a take linked to the edit and original. Undo selects that original and restores its lyrics without deleting the alternative. Subsequent edits use the chosen master as their source. Test retries, stale choices, unavailable engines and edits at either end of a song.

OpenMotion's TimelinePane keeps range selection separate from clip selection. Its timelineEditingHelpers associates edits with a stable target and saves history. Use those interaction ideas with the studio's own waveform, take records and components. No upstream code or assets are incorporated.

Reference: https://github.com/nexu-io/openmotion/tree/main/studio/src

## Slice 3: local motion graphics

The source is a picture master on the render PC. A motion edit pins the source take, picture and half-open sample interval from the range editor. Include a video frame when its presentation timestamp falls inside that interval. For constant frame rate, round both sample bounds up on the picture clock. Reject an empty frame selection.

Store each candidate's scene data with its section edit alternative. A scene has relative start and end frames, lyric text, an accent color, placement and motion. Pass only the selected lyrics, frame count and user direction to a loopback model. Validate the returned data before rendering. The model supplies values for a fixed HTML document. It cannot supply scripts, CSS, URLs or assets. Test with an injected model. Generation and rendering use local resources and cost zero credits. Configure MOTION_MODEL on the worker with an installed Ollama model served on loopback port 11434. Install the Chromium revision for the worker's pinned Playwright and put FFmpeg and ffprobe on its PATH.

Drive Chromium from the integer frame index, with a fixed viewport, scale, font and renderer version. Capture transparent frames and composite them over the source picture with FFmpeg. Preserve the source audio. Keep a lossless master for subsequent edits and a browser preview for comparison. Hash decoded frames before, inside and after the edit, and repeat the render from identical scene data to check determinism.

Use slice 1 section edits and parent take links for A/B, pick and undo. Picking retains the candidate and source, and the next edit starts from the chosen picture. Undo follows the parent link. Audio and picture regeneration keep their existing controls. The motion choice presents a local prompt and the zero-credit cost.

OpenMotion is a design reference for HTML scene rendering. Implement the layer independently. Any future copied Apache-2.0 code must keep its license header and be recorded in NOTICE. Exclude upstream templates, reference-brand recreations, media and fonts.
