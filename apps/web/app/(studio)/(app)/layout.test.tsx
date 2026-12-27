// @vitest-environment node
import { expect, it, vi } from "vitest";
import PrivateLayout from "./layout";

const requestHeaders = vi.hoisted(() => vi.fn(async () => new Headers()));
vi.mock("next/headers", () => ({ headers: requestHeaders }));
it("passes the Cloudflare tunnel flag to the Studio shell", async () => {
  requestHeaders.mockResolvedValueOnce(new Headers({ "cf-ray": "test" }));
  expect((await PrivateLayout({ children: null })).props.remote).toBe(true);
});
vi.mock("@/lib/auth", () => ({
  requireProfile: async () => ({
    supabase: {
      from: () => ({
        select: () => ({
          order: () => ({
            limit: () => ({ maybeSingle: async () => ({ data: null }) }),
          }),
        }),
      }),
    },
    user: {},
    profile: { role: "admin" },
  }),
}));
vi.mock("@/lib/studio/playlists", () => ({ loadPlaylists: async () => [] }));
vi.mock("@/components/studio/studio-shell", () => ({
  StudioShell: () => null,
}));
it("passes missing desktop tools through the private layout", async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  vi.stubEnv("MDF_FFPROBE", "absent-file");
  try {
    const shell = await PrivateLayout({ children: null });
    expect(shell.props.worker.missingMedia).toContain("ffprobe");
  } finally {
    vi.unstubAllEnvs();
  }
});
