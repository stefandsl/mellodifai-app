import { meshTheme } from "../../web/src/themes/mesh/mesh.js";
import { decodePng, resize } from "./icon.mjs";

// Read the dark RGB triple from the generated light-dark() token.
function darkRgb(token) {
  const match = /rgb\((\d+) (\d+) (\d+)(?: \/ [\d.]+)?\)\)$/.exec(
    meshTheme.tokens[token] ?? meshTheme.localTokens[token],
  );
  if (!match) throw new Error(`Missing Mesh colour: ${token}`);
  return match.slice(1).map(Number);
}

// MUI's bottom-up 24-bit welcome and finish sidebar.
export function wizardBitmap(png) {
  const width = 164;
  const height = 314;
  const stride = Math.ceil((width * 3) / 4) * 4;
  const bmp = Buffer.alloc(54 + stride * height);
  bmp.write("BM");
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  const mark = resize(decodePng(png), 96);
  const ink = darkRgb("--color-background-body");
  const glows = [
    { x: 152, y: 296, color: darkRgb("--mesh-ember") },
    { x: 12, y: 312, color: darkRgb("--mesh-brass") },
    { x: 0, y: 38, color: darkRgb("--mesh-iris") },
  ];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb = [...ink];
      for (const glow of glows) {
        const a =
          0.62 *
          Math.exp(-(((x - glow.x) / 104) ** 2 + ((y - glow.y) / 86) ** 2));
        for (let c = 0; c < 3; c++) rgb[c] += a * (glow.color[c] - rgb[c]);
      }
      const col = x - 34;
      const row = y - 109;
      if (col >= 0 && col < 96 && row >= 0 && row < 96) {
        const i = 4 * (row * 96 + col);
        const a = mark.pixels[i + 3] / 255;
        for (let c = 0; c < 3; c++) rgb[c] += a * (mark.pixels[i + c] - rgb[c]);
      }
      const offset = 54 + (height - 1 - y) * stride + 3 * x;
      for (let c = 0; c < 3; c++) bmp[offset + 2 - c] = Math.round(rgb[c]);
    }
  }
  return bmp;
}
