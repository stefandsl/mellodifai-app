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
