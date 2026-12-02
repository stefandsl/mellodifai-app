// @vitest-environment node
import { readFileSync } from "node:fs";
import { t } from "@mellodifai/shared";
import { describe, expect, it, vi } from "vitest";
import manifest from "./manifest";

vi.mock("next/font/google", () => ({
  Geist: () => ({ variable: "--font-geist" }),
  Geist_Mono: () => ({ variable: "--font-geist-mono-face" }),
}));

vi.mock("@/lib/locale", () => ({
  getLocale: vi.fn(),
}));

import { getLocale } from "@/lib/locale";
import { renderHomeStatic } from "@/lib/site/render-static-entry";
import { generateMetadata } from "./(studio)/layout";

describe("Edge app window title and web manifest", () => {
  it("declares MellodifAI as web manifest name and short_name", () => {
    const data = manifest();
    expect(data.name).toBe("MellodifAI");
    expect(data.short_name).toBe("MellodifAI");
    expect(data.display).toBe("standalone");
    expect(data.start_url).toBe("/");
    const png = readFileSync(new URL("./icon.png", import.meta.url));
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    expect(data.icons).toEqual([
      {
        src: "/icon.png",
        sizes: `${width}x${height}`,
        type: "image/png",
      },
    ]);
    expect(data.icons?.[0]?.sizes).toBe("512x512");
  });

  it("uses capitalized MellodifAI for app.name and Studio document title in every locale", async () => {
    for (const lang of ["it", "en"] as const) {
      expect(t(lang, "app.name")).toBe("MellodifAI");
      vi.mocked(getLocale).mockResolvedValueOnce(lang);
      const metadata = await generateMetadata();
      expect(metadata.title).toBe("MellodifAI");
    }
  });

  it("links the web manifest in static site pages", () => {
    const { html } = renderHomeStatic("it");
    expect(html).toContain(
      '<link rel="manifest" href="/manifest.webmanifest"/>',
    );
  });
});
