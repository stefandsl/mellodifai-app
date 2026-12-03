// @vitest-environment node
import { expect, it, vi } from "vitest";
import PrivateLayout from "./layout";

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
