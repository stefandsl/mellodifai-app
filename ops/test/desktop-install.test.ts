import { describe, expect, it, vi } from "vitest";
import { nativeInstallMessage } from "../lib/desktop.js";
import { runtimePath } from "../lib/envs.js";
import { assertNativeDiskFree } from "../lib/native/host.js";

const gib = 1024 ** 3;
const free = (path: string) => (path.startsWith("C:") ? gib : 28 * gib);

describe("desktop install disk policy", () => {
  it("uses the data volume even when C: is nearly full", () => {
    expect(() =>
      assertNativeDiskFree("desktop", "E:\\App\\data", 8 * gib, free, "win32"),
    ).not.toThrow();
  });
  it("accepts enough space on C: and reports the required GB otherwise", () => {
    expect(() =>
      assertNativeDiskFree(
        "desktop",
        "C:\\App\\data",
        8 * gib,
        () => 10 * gib,
        "win32",
      ),
    ).not.toThrow();
    expect(() =>
      assertNativeDiskFree("desktop", "C:\\App\\data", 8 * gib, free, "win32"),
    ).toThrow(/C:.*8 GB/);
  });
  it.each(["prod", "e2e", "dev", "ci"] as const)(
    "retains the owner C: guard for %s",
    (env) => {
      expect(() =>
        assertNativeDiskFree(env, "E:\\lab", 8 * gib, free, "win32"),
      ).toThrow(/C:.*20 GB/);
    },
  );
  it("permits runtime files only under the desktop data folder on C:", () => {
    vi.stubEnv("MELLODIFAI_DESKTOP_DATA", "C:\\App\\data");
    vi.stubEnv("MELLODIFAI_ROOT", "C:\\App\\data");
    try {
      for (const env of ["prod", "e2e", "dev", "ci"] as const) {
        expect(() => runtimePath("C:\\App\\data", env)).toThrow();
      }
      expect(runtimePath("C:\\App\\data\\logs", "desktop")).toBe(
        "C:\\App\\data\\logs",
      );
      expect(() => runtimePath("C:\\App\\data2", "desktop")).toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

it.each([
  ["ENOSPC", /spazio.*[A-Z]:.*5 GB/i],
  ["initdb failed (0xC0000135)", /DLL.*reinstalla/i],
  ["fetch failed", /Internet/],
  ["EADDRINUSE: port 46322", /porta.*46322/i],
  ["Checksum mismatch for archive.zip", /Checksum mismatch for archive.zip/],
])("explains native preparation failure %s", (error, expected) => {
  const message = nativeInstallMessage(new Error(String(error)));
  expect(message).toMatch(expected as RegExp);
  if (error !== "fetch failed") expect(message).not.toContain("Internet");
  expect(message).not.toMatch(/[\r\n]/);
});
