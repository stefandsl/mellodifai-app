// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { welcomeRequest } from "./welcome-response";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  getUser: vi.fn(),
  profile: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: mocks.getUser, updateUser: mocks.update },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.profile }) }),
    }),
  }),
}));
vi.mock("./serve-static-site", () => ({
  getRequestLocale: () => "en",
  serveStaticAsset: () =>
    new Response(
      '<input data-choice="lyrics"><p role="status" data-welcome-status="true"></p><span data-welcome-name="true"></span>',
      { headers: { "Cache-Control": "private, no-store" } },
    ),
}));
const origin = "http://127.0.0.1:3277";
function post(answer: string, site = origin) {
  return new NextRequest(`${origin}/welcome`, {
    method: "POST",
    headers: { origin: site, host: new URL(origin).host },
    body: new URLSearchParams({ answer }),
  });
}

describe("welcome account preference", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getUser.mockResolvedValue({
      data: { user: { id: "member", user_metadata: {} } },
    });
    mocks.profile.mockResolvedValue({ data: { id: "member" } });
  });
  it("refuses a foreign origin before reading account data", async () => {
    expect(
      (await welcomeRequest(post("lyrics", "https://example.org"))).status,
    ).toBe(403);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it("requires an enabled profile", async () => {
    mocks.profile.mockResolvedValue({ data: null });
    expect(
      (await welcomeRequest(post("lyrics"))).headers.get("Location"),
    ).toContain("not-allowed");
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("rejects an unknown choice without a write", async () => {
    expect((await welcomeRequest(post("admin"))).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("keeps the selected answer and reports an unsuccessful save", async () => {
    mocks.update.mockResolvedValue({ error: { message: "unavailable" } });
    const response = await welcomeRequest(post("lyrics"));
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain('data-choice="lyrics" checked');
    expect(html).toContain("Your choice could not be saved.");
    expect(mocks.update).toHaveBeenCalledWith({
      data: { welcome_answer: "lyrics" },
    });
  });
  it("escapes account text in private ready HTML", async () => {
    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: "member",
          user_metadata: {
            welcome_answer: "lyrics",
            full_name: "<Ada&> Example",
          },
        },
      },
    });
    const response = await welcomeRequest(
      new NextRequest(`${origin}/welcome/ready`),
      true,
    );
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).toContain(", &lt;Ada&amp;&gt;");
  });
});
