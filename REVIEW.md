# Review rules

## Windows installer

1. Measure the installed app and data before checking update space, preserve the database reserve, and exercise a silent update on a constrained volume.
2. Scan all owner-facing desktop and installer strings for apostrophes used as Italian accents.
3. Carry the selected stack through runtime path validation and test production and lab paths with desktop environment variables present.
4. Exercise the actual system volume path and verify the free-space probe receives it.
5. Preserve the email as one quoted argument when relaunching the installer.
6. Name the data volume and the required free GB when reporting ENOSPC.
7. Check PE imports recursively against shipped libraries and the clean Windows baseline, and distribute the licensed release CRT from Microsoft.
8. Verify PostgREST resolves libpq using the PostgreSQL bin directory in its actual launch environment.
9. Preserve the child exit status in hexadecimal and redact stderr before writing startup diagnostics.
10. Give a missing runtime DLL an actionable Italian repair message.
11. Show one localized space requirement on the directory page, including its reserve.
12. Test a first boot that failed before creating data: it must start over by itself, and only a data folder with content may block a start.
13. Keep the message of a NativeDiagnosticError intact at every boundary that reduces unsafe errors; test the reduction with both error kinds.
14. Signal the GUI launcher to close its startup status window right after opening the app browser instead of waiting for post-launch sign-in checks, while keeping process-exit closure as fallback; test both the signal path and the exit/failure fallbacks.
15. Never pass build, output, icon, or source paths through `cmd.exe` batch parsing when compiling Windows helpers; capture the MSVC environment separately and invoke `rc.exe` and `cl.exe` directly on staged ASCII filenames, and test paths containing non-ASCII characters, `%`, and `&`.
16. Test workflow liveness checks by running the actual workflow step against both an exited process with fresh status output and a live poller, not by substring-matching a command name shared with later lines.
17. Save `GetLastError()` immediately after `CreateProcessW` before closing handles or canceling overlapped pipe I/O, and verify the logged Windows error code when `node.exe` is missing on an interactive launch.
18. Create the launcher ready pipe with `FILE_FLAG_FIRST_PIPE_INSTANCE`, a cryptographically random suffix, and a protected current-user DACL; test that a pre-created pipe is refused and that process-exit fallback still closes the status window.
19. Test production launcher-signal wiring by running the real `ops/desktop.ts` `openBrowser` function against the real `MellodifAI.exe` launcher rather than substring-matching source text, so filtering the environment through `desktopBaseEnv` fails the test.
20. Keep a single production `signalLauncherReady` implementation in `ops/lib/desktop.ts` and exercise it directly in the GUI launcher E2E test instead of maintaining an unused copy in `apps/windows/src/run.mjs`.
21. Verify a pipe or object DACL by resolving its ACEs to binary SIDs (exactly one allow ACE, `EqualSid` with the token user), in the launcher after creation and in tests, never by matching SDDL text, because Windows writes well-known accounts as aliases such as `LA` for the built-in Administrator.

22. Measure fresh Edge window bounds against the work area at 100%, 125% and 150% scaling and reopen a resized profile.
23. Check translation switches on the dedicated Edge launch with an English browser and Italian content.
24. Inspect the final progress label as well as the uninstaller header.
25. Measure first preparation from timestamped package, native, database, build and service startup markers.

26. Reopen the real sign-in HTML in headed Edge after resizing, then move its saved rectangle to a disconnected display and reopen it again.
27. Seed both tabbed-window placement and unrelated app placement before checking a fresh owner window.
28. Remove display metrics at each launcher boundary and verify the resulting Edge arguments at the spawn call.
29. Exercise the native display query and count display probes when the default browser handles sign-in.

30. Verify Edge reports a maximized window on reopen and that normal windows still receive the saved, clamped geometry.

## General

1. Route every custom Enter action, including modified shortcuts and menu activation, through the shared IME helper and include its handler in the call-site tests.
2. Verify a progressively enhanced control against the existing mesh design in both themes at phone, tablet and desktop widths on Chromium, Firefox and WebKit.
3. Exercise both composition event orders on a real field. After compositionend, a confirming Enter with keyCode 229 must leave the draft editable until the next ordinary Enter.
4. Style the visible switch track and thumb from the first render. Check the first visible frame for a native checkbox.
5. Declare newly supported input attributes on React's InputHTMLAttributes and verify that the typed JSX emits the intended DOM attribute.
6. Remove the dependency, loader and bundler rule together when retiring a polyfill. Any retained source rewrite must fail a test when its expected input changes.

7. Exercise case-normalized Enter comparisons and root-only scan exclusions.

## Studio

1. For a rendering optimization, compare the same animation phase on main and the branch at each supported viewport and measure frame rate during playback with the approved appearance enabled.
2. Exercise document navigation during a pending library refresh with a real anchor click. Trace canceled requests and verify the browser reaches the requested destination.
3. Keep a private track selected across signed URL renewal in a fake-clock test and verify playback resumes at the same position.
4. Run the editor without Web Audio and verify that preview is disabled and the exported trim contains the expected samples.
5. Apply the same PCM edit with and without Web Audio and compare the complete WAV output, including the sample rate and encoded sample values.
6. Exercise the refresh action with local headers and a Cloudflare cf-ray header.
7. Click a document link during a pending project status refresh in Firefox and WebKit and verify the destination survives cancellation.
8. Trigger an audio error before the renewal timer fires and verify the private track resumes at its previous position.
9. Check notification visibility while each karaoke theme is open.
10. Clear or key a settled job suppression flag outside modal-only effects so a job row reused after the dialog was closed is watched when reopened.
11. Bound and prune session-scoped suppression maps when fresh data arrives so jobs whose dialogs are never reopened cannot grow the store without limit.
12. Dispatch a pending studio refresh only when the flight slot is free and no navigation is awaiting commit.
13. Navigate during a one-shot studio refresh and verify that the destination receives the committed update without another caller.
14. Start the 15 s deadline when the refresh POST is sent. Hold that POST, queue a user action, and verify cancellation sends the user action before the single recovery POST.
15. Hold navigation across a timeout and verify a pathname commit preserves a retry already posting to that destination. When a caller observes a changed pathname before transport starts, verify the old action is canceled.
16. Exercise the navigation hook and cross-path popstate before and after POST start. Keep a streaming POST in its slot until settlement and send one destination refresh.

10. Measure the localized repair link within a real list card at narrow column widths on wide screens.
11. Render queued audio-only and Visualizer songs alongside deferred lyric songs before changing the repair guard.
12. Read the rotating creation examples in Italian and check accented weekdays.
13. Scan the Italian interface, including public agent guides, for missing final accents.
14. Load the rewrite stylesheet with the initial editor document and toggle the first selected line after a cold navigation.

## Auth

1. Keep any app-side non-owner email send cap strictly below GoTrue's configured `auth.rate_limit.email_sent` with reserved owner headroom, and test owner delivery against that GoTrue cap after non-owner sends hit their limit.
2. Enforce a per-IP (IPv6 `/64`) code-check limit across emails before reserving per-email maps, key IPv6 rate limits by `/64` in the edge proxy as well as the web app, and never refuse the configured owner email solely because a rate-limit map is full.
3. State only the real auth lockout guarantees in documentation and name the emailed sign-in link as the fallback when distributed guessing invalidates 6-digit codes.
4. Release every pre-reserved rate-limit and failure-counter slot in `catch` when `verifyOtp` or another upstream verification call throws.
5. Charge owner-address and other sends to separate hourly budgets whose sum fits GoTrue. Check both flood orders and count upstream calls.
6. Describe quota guarantees by recipient address. Identify who can exhaust each budget and document recovery with the latest emailed link or the local link generator.
7. Test successful verification past the per-IP failure threshold with distinct emails from one IP.
8. Bound the number of active sign-in map entries one IPv6 /48 can create by rotating /64s. Exercise sends, checks, an unrelated /48 and window expiry.

9. Check the registration link on the single-owner desktop login and the hosted login.

## Installed media workflows

1. Import a real WAV with only Windows directories on PATH, wait for audio_ready and verify the worker used the installed ffmpeg and ffprobe.
2. Run a real Visualizer render using the pinned browser from desktop preparation and probe both streams of the result.
3. Pin the yt-dlp archive with its notices and pass its Node and ffmpeg locations to the downloader.
4. Audit each stage through its child processes, scripts, Python packages, models and assets. Explain unavailable desktop workflows in Italian and English before dispatch.
5. Check dependencies again at paid submission. Remove a later tool in a test and count both reservations and provider calls.
6. Keep desktop dependency names in service logs and exercise the localized feature, repair and legacy job messages in both interface languages.
   Check hosted error details and uncertain paid submissions when changing the shared formatter.
7. Exercise both the rendering notification and the studio error panel with a subprocess failure containing a private path.
8. Try a text file named like audio and verify the import dialog refuses it before creating a song.
9. Exercise analysis and AI writing with a valid input and a missing OpenRouter key.
10. Request a bundled stock JPEG on a fresh install and render with that same background.
11. Inspect accessible close labels in the import dialog in each supported interface language.
12. Run the backup shortcut through the windowed launcher and present the result in Italian.
13. Render the installed visualizer on a host with fewer than eight cores. Match the default concurrency to the CPUs available to the process.
14. Exercise an MP3 with embedded artwork on Windows WebKit. Validate the encoded audio even when the browser lacks a playback decoder.

15. Remove each optional media tool and fail its verified download on a fresh install and an upgrade. Start core services, exercise unaffected jobs, then retry preparation. Withhold executable paths when the artifact marker or required files fail verification.
16. Feed provider key and credit errors through the Node subprocess wrapper. Identify the renderer before showing a video failure.
17. Check failed-job text and hover titles in the library, Video Studio and rewrite editor in each interface language.
18. Disable each dispatch, key, artifact-file and executable-path guard independently and require its regression test to fail.
19. Submit a song without a video choice through every paid entry point and exercise take selection for audio and visualizer songs.
20. Store language-independent worker failure codes and translate them once in the reader’s interface language.
21. Submit disguised text through both audio pickers and probe the stored recording before the first paid draft or generation.
22. Compare browser admission with ffprobe on padded MP3, ADPCM, zero-size WAV data chunks and renamed MP2 and AAC. Check duration rounding.
23. Run waveform extraction with an empty PATH using the executable supplied to the installed web process.
24. Launch a real backup twice while observing its status window, console visibility and the completed database dump.
25. Stall a Python capability check and exercise concurrent calls, time limits, cached success and retry after failure. Verify Bash resolution with an empty PATH.
26. Read the preparation message during media-only repair as well as first installation.

27. Compare the database health version with the newest migration in the checkout. Record the seed and elapsed time for an intermittent CI failure.
28. Follow a legacy lyric song through approval, deferred generation, video repair and same-stage retry, including an already failed version.
29. Disable each media guard independently at its real caller, including keyboard submission, layout propagation and localized failure notifications.
30. Exercise renderer failures containing missing-file and missing-module diagnostics.
31. Exercise the shipped Kie balance and throttling messages through submission, settlement and the localized reader.
32. Check that a Windows account name containing spaces is fully removed from unexpected errors.
33. Read the bundled take-scoring notice in each supported interface language.
34. Reject renamed documents, images and legacy encoded text while admitting unfamiliar binary audio to the server probe.
35. Remove a required tool after ledger authorization and verify zero settlement, cleared submission markers and safe retry.
36. Exercise media-only repair below the full preparation budget with ffmpeg absent.

37. Reject a paid generate call with an ordinary subprocess error and check the unsettled ledger, submission state and on-disk marker.
38. Exercise both project output buttons during lyric review, drafting and queued generation. Refuse retry when saving the replacement fails.
39. Follow the repair link from a deferred feed card and identify the supported outputs in the interface language.
40. Claim a legacy timing job on the bundled engine and verify that the paid takes return to review with a fresh render attempt.
41. Offer supported output choices on the project page before selecting a paid take for an unsupported lyric video.
42. Charge missing ffmpeg preparation for both the pinned archive and every file retained during extraction.
43. Exercise the disk threshold with real artifact markers and required files, including a missing ffprobe in an otherwise installed ffmpeg directory.

44. Stop a worker after recovering a timing job, reclaim the job and verify the replacement render attempt survives.
45. Exercise bundled timing recovery with the master assets seeded by a rerender and verify the selected take survives.

46. Reclaim a timing job whose idempotency key includes a retry suffix after its replacement attempt is saved.
47. Recover a changed take without a seeded master and check the selected take after the attempt increases.
48. Render an audio-ready desktop card, open its stems menu and check the disabled action and localized reason.
49. Submit a local recording through the file picker and verify the source used by card and video labels.
50. Advance the balance refresh clock with no Kie key and count refresh calls.
51. Check native button disability and a real click with a valid song prompt and missing keys.

52. Start the worker with and without a Kie key and count balance reads at startup and after ten minutes.
53. Read the unavailable stems message and inspect the deferred lyric repair link's hover title for internal tool names.
54. Measure the menu button width on the narrowest real localized card.
55. Submit a fetched Suno share link and check the recorded source, author and URL.

56. Assert the server and worker logs include the stage and its dependencies when bundled dispatch is refused.
57. Render the stems screen in both languages and read the subtitle for internal tool names.
58. Render persisted and current uncertain paid submissions, balance refusals, short audio and low storage through the bundled error panel.
59. Check a hosted failure in the rewrite panel, render control, videos tile and completion toast.
60. Check missing component names and subprocess stderr with both hosted and custom engines.
61. Activate the static agents button before the island loads and verify one open followed by one close.
62. Reject the server action for a single observed version transition and count refresh requests on subsequent polls.

63. Hold a timeline refresh through another version and job transition. Verify that the job is visible before releasing the request and that one follow-up is sent.

64. Pause mobile hero markup after the first word and compare the copy and heading bounds with the complete response.

## Windows runner

1. Exercise the effective Playwright server configurations for CI and verify each forwards stdout and stderr during startup, including the rollback site server.
2. Run the isolated install with distinct runner-temp and restored-store paths and verify which store pnpm actually receives.
3. Probe each Playwright server child with an unrelated parent variable and assert only selected scalar fields or exit codes.
4. Exercise GUI launchers with a junction to the test runtime so removing the fixture never needs to unlink a mapped executable.
5. Interrupt a config process and start concurrent runs alongside an unrelated cache directory. Verify only the interrupted run is swept.
6. Stop a live service with its recorded host identity and verify tree termination and process exit.
7. Exercise temp selection with system-volume candidates and a configured data root on another drive.

8. Inspect the exported trace and failure context from an authenticated browser fixture for credential-bearing fields and verify action timing survives.
9. Sweep a cache carrying a valid path and dead PID but a different host.

## Round-trip regression checks

1. Count refresh requests for a stable active, idle or deleted version through permanent rejection and recovery. Superseding status, hidden tabs and unmounts must stop stale retries.
2. Hold the first refresh POST through its timeout. Confirm observers only after the recovery POST settles and count both requests.
3. Accept highlighted source lines only inside the Test source section and within the named spec file.
4. Exercise two pre-island menu activations and verify Enter and Space focus the first item only while the trigger retains focus.
5. Read the failed Video Studio render message in the dialog and check its hover title independently.
6. Render persisted uncertain Kie messages in both interface languages for bundled, hosted and custom engines. Verify the dashboard instruction precedes retry.
7. For navigation timeouts, retain the committed route pattern, document readiness and recent HTTP methods and statuses. Exercise each exported field with hostile input.
8. Exercise the installed Next action queue with the transformed server action reducer with a reference mask that preserves argument zero and verify the refresh POST encodes an empty argument list.
9. Restore a cached document after abandoning active and queued refreshes. Count recovery requests without another caller.
10. Read diagnostic locations only in the bounded test metadata header and validate the spec name and coordinates before exporting them.
11. After the project URL commits, verify the project status is visible in each browser.
12. After successful refresh delivery, count one delayed retry while status props stay stale and none once the matching props render.
13. Expand the diagnostics artifact name for every browser across two attempts of the same workflow run and check that all names differ.
14. Count client refreshes after song creation when the action revalidates the feed and when a committed result returns before revalidation.
15. Truncate a location mid-column at the metadata limit and reject its valid-looking prefix.
16. Reject zero in each diagnostic coordinate and highlighted source row.
17. Inject Unicode line separators and stray fences into the page snapshot and verify it cannot supply a source marker.
18. Bound trace frame coordinates by the named spec and its UTF-16 line width.
19. Hold a navigation past the transport deadline and read the state published to React before dispatching the destination POST. Exercise a canceled navigation that never commits.
