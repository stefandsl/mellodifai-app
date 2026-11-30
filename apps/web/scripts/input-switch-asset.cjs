// Turbopack bundles relative URL assets but does not implement import.meta.resolve.
module.exports = function inputSwitchAsset(source) {
  return source.replace(
    "import.meta.resolve('./input-switch-polyfill.css')",
    "new URL('./input-switch-polyfill.css', import.meta.url)",
  );
};
