import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { fixture } from "./native/fixtures.js";
import { testTempBase } from "./temp-base.js";

vi.mock("node:os", async (original) => ({
  ...(await original<typeof import("node:os")>()),
  tmpdir: vi.fn(),
}));

it("uses the configured data root before the fixed drive fallback on Windows", () => {
  const root = fixture();
  vi.mocked(tmpdir).mockReturnValue("C:/tmp");
  vi.stubGlobal("process", {
    ...process,
    platform: "win32",
    env: {
      ...process.env,
      RUNNER_TEMP: "C:/runner",
      TEMP: "C:/temp",
      MELLODIFAI_ROOT: root,
    },
  });
  try {
    expect(testTempBase()).toBe(resolve(root, "tmp"));
  } finally {
    vi.unstubAllGlobals();
  }
});
