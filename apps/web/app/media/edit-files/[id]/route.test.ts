// @vitest-environment node
import { expect, it, vi } from "vitest";
import { GET } from "./route";

const mock = vi.hoisted(() => ({
  claims: vi.fn(),
  eq: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@mellodifai/shared/edit-download", () => ({
  editDownload: mock.download,
}));
vi.mock("@/lib/supabase/server", () => ({
  getSessionClaims: mock.claims,
  createClient: async () => {
    const row = {
      path: "edit.xml",
      interchange_path: "exports/edit.xml",
      versions: { project_id: "p", lang: "en" },
    };
    const filters = new Map();
    const query = {
      from: () => query,
      select: () => query,
      eq: (key: string, value: string) => {
        filters.set(key, value);
        mock.eq(key, value);
        return query;
      },
      maybeSingle: async () => ({
        data: filters.get("owner_id") === "visitor" ? null : row,
      }),
    };
    return query;
  },
}));
const id = crypto.randomUUID();
const call = () =>
  GET(new Request("http://localhost"), { params: Promise.resolve({ id }) });
it("denies missing and foreign sessions before opening the file", async () => {
  for (const claims of [null, { sub: "visitor" }]) {
    mock.claims.mockResolvedValue(claims);
    expect((await call()).status).toBe(404);
  }
  expect(mock.download).not.toHaveBeenCalled();
});
it("streams the owner's edit companion", async () => {
  mock.claims.mockResolvedValue({ sub: "owner" });
  mock.download.mockResolvedValue(new Response("full source"));
  expect(await (await call()).text()).toBe("full source");
  expect(mock.eq).toHaveBeenCalledWith("owner_id", "owner");
  expect(mock.eq).toHaveBeenCalledWith("id", id);
  expect(mock.eq).toHaveBeenCalledWith("kind", "edit");
  expect(mock.download).toHaveBeenCalledWith(
    expect.stringMatching(/projects[\\/]p[\\/]en$/u),
    "edit.xml",
    true,
  );
});
