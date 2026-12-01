# Review rules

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
