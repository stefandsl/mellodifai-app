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

## General

1. Route every custom Enter action, including modified shortcuts and menu activation, through the shared IME helper and include its handler in the call-site tests.
2. Verify a progressively enhanced control against the existing mesh design in both themes at phone, tablet and desktop widths on Chromium, Firefox and WebKit.
3. Exercise both composition event orders on a real field. After compositionend, a confirming Enter with keyCode 229 must leave the draft editable until the next ordinary Enter.
4. Style the visible switch track and thumb from the first render. Check the first visible frame for a native checkbox.
5. Declare newly supported input attributes on React's InputHTMLAttributes and verify that the typed JSX emits the intended DOM attribute.
6. Remove the dependency, loader and bundler rule together when retiring a polyfill. Any retained source rewrite must fail a test when its expected input changes.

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
12. Release single-flight refresh locks on timeout and navigation so an abandoned Server Action never blocks later refreshes or lets late settlement clobber a newer run.
13. Navigate during a one-shot studio refresh and verify that the destination receives the committed update without another caller.
14. Exercise a refresh behind a slow user action and bound the POST from transport start, including one recovery attempt if the POST hangs.

## Auth

1. Keep any app-side non-owner email send cap strictly below GoTrue's configured `auth.rate_limit.email_sent` with reserved owner headroom, and test owner delivery against that GoTrue cap after non-owner sends hit their limit.
2. Enforce a per-IP (IPv6 `/64`) code-check limit across emails before reserving per-email maps, key IPv6 rate limits by `/64` in the edge proxy as well as the web app, and never refuse the configured owner email solely because a rate-limit map is full.
3. State only the real auth lockout guarantees in documentation and name the emailed sign-in link as the fallback when distributed guessing invalidates 6-digit codes.
4. Release every pre-reserved rate-limit and failure-counter slot in `catch` when `verifyOtp` or another upstream verification call throws.
5. Charge owner-address and other sends to separate hourly budgets whose sum fits GoTrue. Check both flood orders and count upstream calls.
6. Describe quota guarantees by recipient address. Identify who can exhaust each budget and document recovery with the latest emailed link or the local link generator.
7. Test successful verification past the per-IP failure threshold with distinct emails from one IP.
8. Bound the number of active sign-in map entries one IPv6 /48 can create by rotating /64s. Exercise sends, checks, an unrelated /48 and window expiry.
