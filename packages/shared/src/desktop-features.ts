// Dependencies of workflows that use the external engine rather than the bundled song engine.
export const desktopRequirements: Record<string, string> = {
  stems: "Python, PyTorch, Demucs (htdemucs)",
  align_lyrics: "Python, PyTorch, Whisper",
  remake_ingest: "Python, Demucs, beat_this, librosa, LaBSE",
  remake_analyse: "Python, Demucs, beat_this, librosa, LaBSE",
  remake_rewrite: "Python, sentence-transformers, LaBSE",
  timing: "Bash, Python, Demucs, Pillow, workspace_pipeline.sh",
  storyboard: "workspace_pipeline.sh",
  render_master: "Remotion motion/scripts/r.mjs",
  render_hook: "Remotion motion/scripts/r.mjs",
  art: "Python, Pillow, make_srt.py",
  publish: "Python, publish/yt.py",
  set_privacy: "Python, publish/yt.py",
};

export function desktopFeatureReason(stage: string, lang: "en" | "it") {
  const tools = desktopRequirements[stage];
  if (!tools) return null;
  return lang === "it"
    ? "Questa funzione richiede componenti non inclusi nell’app: " + tools + "."
    : "This feature requires components outside the bundled app: " +
        tools +
        ".";
}
