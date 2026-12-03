import { afterEach, expect, it, vi } from "vitest";
import { installNative } from "../../lib/native/build.js";
import { runNativeCommand } from "../../lib/native/stack.js";

const { available } = vi.hoisted(() => ({ available: vi.fn() }));
vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  statfsSync: (path: string) => ({ bavail: available(path), bsize: 1 }),
}));
vi.mock("../../lib/native/build.js", async (original) => ({
  ...(await original<typeof import("../../lib/native/build.js")>()),
  installNative: vi.fn(),
  nativeTools: vi.fn(),
}));

vi.mock("../../lib/native/artifacts.js", async (original) => ({
  ...(await original<typeof import("../../lib/native/artifacts.js")>()),
  requireArtifact: (name: string) => {
    if (name !== "go") throw new Error("Missing " + name);
  },
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it.skipIf(process.platform !== "win32")(
  "installs on the data volume when the system disk is low; the lab still refuses",
  async () => {
    const root = "E:\\Example\\data";
    vi.stubEnv("MELLODIFAI_ROOT", root);
    available.mockImplementation((path) =>
      path === root ? 28 * 1024 ** 3 : 1024 ** 3,
    );
    const deps = { writeEnvFile: vi.fn() };
    await runNativeCommand("install", "desktop", {}, deps);
    expect(installNative).toHaveBeenCalledWith(
      expect.objectContaining({ desktopMedia: true }),
    );
    expect(available).toHaveBeenCalledWith(root);
    expect(installNative).toHaveBeenCalledOnce();
    await expect(runNativeCommand("install", "e2e", {}, deps)).rejects.toThrow(
      /20 GB/,
    );
    expect(installNative).toHaveBeenCalledOnce();
  },
);

it("uses the media repair budget with core installed and ffmpeg missing", async () => {
  available.mockReturnValue(6 * 1024 ** 3);
  await runNativeCommand("install", "desktop", {}, { writeEnvFile: vi.fn() });
  expect(installNative).toHaveBeenCalledOnce();
});
