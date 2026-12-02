"use client";

import { useEffect, useRef, useState } from "react";
import {
  type Color,
  colorCss,
  coverColors,
  guardColor,
} from "@/lib/studio/ambient";
import { usePlayer } from "@/store/player";

const cache = new Map<string, Color[]>();
// Match the viewport's device-pixel backing store so software compositors can
// blit the mesh 1:1 on each veil step without full-screen bilinear resampling.
function meshSize(): [number, number] {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const width = Math.round(window.innerWidth * dpr);
  const height = Math.round(window.innerHeight * dpr);
  // Fall back to the 512x512 tile when either dimension exceeds the 4096 px
  // canvas backing-store limit (for example ultra-wide or very high-DPR displays).
  if (!width || !height || width > 4096 || height > 4096) return [512, 512];
  return [width, height];
}

// A CSS farthest-corner ellipse has radii sqrt(2) times the distances to
// the farther edges. In relative coordinates the same formula fits any viewport.
function karaokeMesh(
  colors: string[],
  base: string,
  width: number,
  height: number,
): HTMLCanvasElement | undefined {
  const tile = document.createElement("canvas");
  tile.width = width;
  tile.height = height;
  const ctx = tile.getContext("2d", { alpha: false });
  if (!ctx) return;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, tile.width, tile.height);
  const stops = [
    [0.16, 0.2, 0.56],
    [0.84, 0.15, 0.57],
    [0.45, 0.9, 0.62],
  ] as const;
  for (const [index, [x, y, end]] of Array.from(stops.entries()).reverse()) {
    const color = colors[index];
    if (!color) return;
    ctx.setTransform(
      tile.width * Math.SQRT2 * Math.max(x, 1 - x),
      0,
      0,
      tile.height * Math.SQRT2 * Math.max(y, 1 - y),
      tile.width * x,
      tile.height * y,
    );
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, end);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color.replace(")", " / 0)"));
    ctx.fillStyle = gradient;
    ctx.fillRect(-2, -2, 4, 4);
  }
  return tile;
}

// Round the ease-in-out curve to the nearest visible veil level. A step spans
// at most two RGB values, so rounding changes a channel by at most one. Even
// spacing on either side of the midpoint preserves the half-strength frame.
function meshEasing(colors: Color[], base: Color): string {
  const distance = Math.max(
    ...colors.flatMap((color) =>
      color.map((value, i) => Math.abs(value - base[i])),
    ),
  );
  const levels = Math.max(2, 2 * Math.ceil((0.35 * distance) / 4));
  const stops: string[] = [];
  let start = 0;
  for (let level = 0; level < levels; level++) {
    // The ease-in-out curve crosses the rounding boundary at y = 3t² - 2t³.
    // Invert y and use its Bézier x coordinate as the CSS time percentage.
    const boundary = (level + 0.5) / levels;
    const t = 0.5 - Math.sin(Math.asin(1 - 2 * boundary) / 3);
    const end = 100 * (3 * (1 - t) * t * (0.42 * (1 - t) + 0.58 * t) + t ** 3);
    stops.push(`${level / levels} ${start}% ${end}%`);
    start = end;
  }
  return `linear(${stops.join(",")}, 1 ${start}% 100%)`;
}
const fallback: Color[] = [
  [94, 42, 64],
  [35, 67, 101],
  [85, 57, 104],
];

export function useGlass() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem("mellodifai-glass") === "on")
        document.documentElement.classList.add("glass");
    } catch {}
    const sync = () =>
      setEnabled(document.documentElement.classList.contains("glass"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  const setGlass = (next: boolean) => {
    document.documentElement.classList.toggle("glass", next);
    try {
      localStorage.setItem("mellodifai-glass", next ? "on" : "off");
    } catch {}
    setEnabled(next);
  };
  return { enabled, setGlass };
}

export function AmbientBackdrop() {
  const showLyrics = usePlayer((state) => state.showLyrics);
  const track = usePlayer((state) => state.queue[state.index]);
  const { enabled } = useGlass();
  const [layers, setLayers] = useState<{
    current: Color[];
    previous: Color[] | null;
  }>({ current: fallback, previous: null });
  const [light, setLight] = useState(false);
  const [meshViewport, setMeshViewport] = useState<[number, number] | null>(
    null,
  );
  const meshUrlRef = useRef<string | undefined>(undefined);
  const palette = layers.current;

  useEffect(() => {
    if (!enabled || !showLyrics) {
      setMeshViewport(null);
      return;
    }
    let timer: number | undefined;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const next = meshSize();
        setMeshViewport((prev) =>
          prev && prev[0] === next[0] && prev[1] === next[1] ? prev : next,
        );
      }, 150);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [enabled, showLyrics]);

  useEffect(() => {
    const sync = () =>
      setLight(document.documentElement.classList.contains("light"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => {
      document.documentElement.dataset.pageHidden = String(document.hidden);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    const showPalette = (colors: Color[]) =>
      setLayers((old) =>
        old.current === colors || old.current.join() === colors.join()
          ? old
          : { current: colors, previous: old.current },
      );
    if (!enabled) return;
    const url = track?.coverUrl;
    if (!url) {
      showPalette(fallback);
      return;
    }
    const saved = cache.get(url);
    if (saved) {
      showPalette(saved);
      return;
    }
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 36;
        canvas.height = 36;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) {
          if (!cancelled) showPalette(fallback);
          return;
        }
        context.drawImage(image, 0, 0, 36, 36);
        const colors = coverColors(context.getImageData(0, 0, 36, 36));
        cache.set(url, colors);
        if (!cancelled) showPalette(colors);
      } catch {
        if (!cancelled) showPalette(fallback);
      }
    };
    image.onerror = () => {
      if (!cancelled) showPalette(fallback);
    };
    image.src = url;
    return () => {
      cancelled = true;
    };
  }, [enabled, track?.coverUrl]);

  useEffect(() => {
    const root = document.documentElement;
    const clearMesh = () => {
      if (meshUrlRef.current) {
        URL.revokeObjectURL(meshUrlRef.current);
        meshUrlRef.current = undefined;
      }
      root.style.removeProperty("--karaoke-mesh");
      root.style.removeProperty("--karaoke-easing");
    };
    if (!enabled) {
      clearMesh();
      return;
    }
    const guarded = palette.map((color) => guardColor(color, light));
    const colors = guarded.map(colorCss);
    colors.forEach((color, index) => {
      root.style.setProperty(`--ambient-${index + 1}`, color);
    });
    if (!showLyrics) {
      clearMesh();
      return;
    }
    const base: Color = light ? [246, 244, 241] : [16, 16, 18];
    const [width, height] = meshViewport ?? meshSize();
    const mesh = karaokeMesh(colors, colorCss(base), width, height);
    let active = true;
    mesh?.toBlob((blob) => {
      if (!active || !blob) return;
      const nextUrl = URL.createObjectURL(blob);
      const prevUrl = meshUrlRef.current;
      meshUrlRef.current = nextUrl;
      root.style.setProperty("--karaoke-mesh", `url("${nextUrl}")`);
      root.style.setProperty("--karaoke-easing", meshEasing(guarded, base));
      if (prevUrl) URL.revokeObjectURL(prevUrl);
    });
    return () => {
      active = false;
    };
  }, [enabled, palette, light, showLyrics, meshViewport]);

  useEffect(() => {
    return () => {
      if (meshUrlRef.current) {
        URL.revokeObjectURL(meshUrlRef.current);
        meshUrlRef.current = undefined;
      }
      document.documentElement.style.removeProperty("--karaoke-mesh");
      document.documentElement.style.removeProperty("--karaoke-easing");
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (!layers.previous) return;
    const timer = window.setTimeout(
      () => setLayers((old) => ({ ...old, previous: null })),
      480,
    );
    return () => window.clearTimeout(timer);
  }, [enabled, layers.previous]);

  if (!enabled) return null;
  const background = (colors: Color[]) => ({
    background: `radial-gradient(ellipse at 18% 18%, ${colorCss(guardColor(colors[0], light))}, transparent 58%), radial-gradient(ellipse at 85% 12%, ${colorCss(guardColor(colors[1], light))}, transparent 60%), radial-gradient(ellipse at 55% 85%, ${colorCss(guardColor(colors[2], light))}, transparent 62%)`,
  });
  return (
    <div
      aria-hidden
      className="ambient-backdrop pointer-events-none absolute inset-0 overflow-hidden"
    >
      {layers.previous && (
        <div className="absolute inset-0" style={background(layers.previous)} />
      )}
      <div
        key={palette.join()}
        className="ambient-enter absolute inset-0"
        style={background(palette)}
      />
    </div>
  );
}
