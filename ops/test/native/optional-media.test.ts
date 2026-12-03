import { expect, it, vi } from "vitest";
import { installArtifact } from "../../lib/native/artifacts.js";
import { installNative } from "../../lib/native/build.js";

vi.mock("../../lib/native/artifacts.js", async (original) => ({
  ...(await original<typeof import("../../lib/native/artifacts.js")>()),
  installArtifact: vi.fn(),
}));
it.each(["ffmpeg", "chrome-headless-shell", "yt-dlp"])(
  "finishes core setup and retries a failed %s download",
  async (missing) => {
    const installed = new Set<string>();
    const install = vi.mocked(installArtifact);
    install.mockImplementation(async (id) => {
      if (id === missing) throw new Error("Checksum mismatch");
      installed.add(id);
      return id;
    });
    const log = vi.fn();
    await installNative({ desktopMedia: true, log });
    expect(log).toHaveBeenCalledWith(expect.stringContaining(missing));
    for (const id of [
      "postgres",
      "storage",
      "auth",
      "ffmpeg",
      "chrome-headless-shell",
      "yt-dlp",
    ])
      expect(installed.has(id)).toBe(id !== missing);
    install.mockImplementation(async (id) => {
      installed.add(id);
      return id;
    });
    await installNative({ desktopMedia: true, log });
    expect(installed.has(missing)).toBe(true);
  },
);
