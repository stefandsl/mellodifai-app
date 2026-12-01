# Studio review rules

1. For a rendering optimization, compare the same animation phase on main and the branch at each supported viewport and measure frame rate during playback with the approved appearance enabled.
2. Exercise document navigation during a pending library refresh with a real anchor click. Trace canceled requests and verify the browser reaches the requested destination.
3. Keep a private track selected across signed URL renewal in a fake-clock test and verify playback resumes at the same position.
4. Run the editor without Web Audio and verify that preview is disabled and the exported trim contains the expected samples.
5. Apply the same PCM edit with and without Web Audio and compare the complete WAV output, including the sample rate and encoded sample values.
6. Exercise the refresh action with local headers and a Cloudflare cf-ray header.
7. Click a document link during a pending project status refresh in Firefox and WebKit and verify the destination survives cancellation.
8. Trigger an audio error before the renewal timer fires and verify the private track resumes at its previous position.
9. Check notification visibility while each karaoke theme is open.
