import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  artifactDir,
  loadManifest,
  platformKey,
} from "../../lib/native/artifacts.js";
import { installNative, recipeIds } from "../../lib/native/build.js";
import { runNativeCommand } from "../../lib/native/stack.js";

const { available } = vi.hoisted(() => ({ available: vi.fn() }));
vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  statfsSync: (path: string) => ({ bavail: available(path), bsize: 1 }),
}));
vi.mock("../../lib/native/build.js", async (original) => ({
  ...(await original<typeof import("../../lib/native/build.js")>()),
  installNative: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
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
    expect(vi.mocked(installNative).mock.calls[0]?.[0]?.desktopMedia).toBe(
      true,
    );
    expect(available).toHaveBeenCalledWith(root);
    expect(installNative).toHaveBeenCalledOnce();
    await expect(runNativeCommand("install", "e2e", {}, deps)).rejects.toThrow(
      /20 GB/,
    );
    expect(installNative).toHaveBeenCalledOnce();
  },
);

// Create only the marker and files that production verifies. The install step is mocked.
function fixtureArtifact(id: string, recipe: string | null = null) {
  const artifact = loadManifest().artifacts[id];
  if (!artifact) throw new Error("Missing fixture artifact");
  const platform = platformKey();
  const pin =
    artifact.downloads[artifact.kind === "source" ? "source" : platform];
  const entry = artifact.entry[platform];
  if (!entry || !pin) throw new Error("Missing fixture pin");
  const dir = artifactDir(id);
  for (const file of [entry, ...pin.notices, ...(pin.required ?? [])]) {
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "");
  }
  writeFileSync(
    join(dir, ".mdf-artifact.json"),
    JSON.stringify({
      id,
      version: artifact.version,
      sha256: pin.sha256,
      recipe,
    }),
  );
  return dir;
}

it("checks the measured repair boundary against verified installation files", async () => {
  // The desktop manifest and disk guard target Windows x64, even on a Unix test host.
  vi.stubGlobal(
    "process",
    Object.create(process, {
      platform: { value: "win32" },
      arch: { value: "x64" },
    }),
  );
  const root = mkdtempSync(join(tmpdir(), "installer-space-"));
  vi.stubEnv("MELLODIFAI_ROOT", root);
  vi.stubEnv("MELLODIFAI_NATIVE_CACHE", join(root, "cache"));
  vi.stubEnv("MDF_NATIVE_DATA_RESERVE_BYTES", String(5 * 1024 ** 3));
  try {
    const recipes = recipeIds();
    for (const id of ["postgres", "postgrest", "go", "node", "mailpit"])
      fixtureArtifact(id);
    fixtureArtifact("auth", recipes.auth);
    fixtureArtifact("storage", recipes.storage);
    const media = 5 * 1024 ** 3 + Math.ceil(491079087 / 1024) * 1024;
    // Archive plus bin/ffmpeg.exe, ffplay.exe, ffprobe.exe, LICENSE and marker.
    const ffmpeg =
      Math.ceil(
        (119467219 + 110590976 + 112080896 + 110374912 + 35147 + 121) / 1024,
      ) * 1024;
    const install = () =>
      runNativeCommand("install", "desktop", {}, { writeEnvFile: vi.fn() });
    available.mockReturnValue(media + ffmpeg - 1);
    await expect(install()).rejects.toThrow(/Spazio insufficiente/);
    expect(installNative).not.toHaveBeenCalled();
    available.mockReturnValue(media + ffmpeg);
    await install();
    const dir = fixtureArtifact("ffmpeg");
    available.mockReturnValue(media);
    await install();
    rmSync(join(dir, "bin", "ffprobe.exe"));
    await expect(install()).rejects.toThrow(/Spazio insufficiente/);
    fixtureArtifact("ffmpeg");
    rmSync(join(artifactDir("go"), ".mdf-artifact.json"));
    await expect(install()).rejects.toThrow(/Spazio insufficiente/);
    expect(installNative).toHaveBeenCalledTimes(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
