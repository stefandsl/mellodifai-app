// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getAuthPage, postAuthPage } from "./auth-page";

const service = vi.hoisted(() => ({
  sendSignInLink: vi.fn(),
  sendSignupLink: vi.fn(),
  verifyEmailCode: vi.fn(),
}));
vi.mock("@/lib/auth-email", () => service);
vi.mock("./serve-static-site", () => ({
  getRequestLocale: () => "en",
  serveStaticAsset: async (_request: NextRequest, name: string) =>
    new Response(name),
}));
const base = "http://127.0.0.1:3001";
function request(
  path: string,
  origin = base,
  fields = { intent: "send", email: "user@example.test", code: "" },
) {
  return new NextRequest(base + path, {
    method: "POST",
    headers: { host: new URL(base).host, origin, accept: "application/json" },
    body: new URLSearchParams(fields),
  });
}
beforeEach(() => {
  vi.stubEnv("SITE_URL", base);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it("selects the closed template by default and rejects direct signup submissions", async () => {
  vi.stubEnv("MELLODIFAI_SIGNUP_OPEN", "");
  expect(
    await (await getAuthPage(new NextRequest(`${base}/signup`))).text(),
  ).toBe("signup-en.html");
  expect((await postAuthPage(request("/signup"))).status).toBe(403);
  expect(service.sendSignupLink).not.toHaveBeenCalled();
});
it("opens only signup and rejects cross-origin or missing-origin form posts", async () => {
  vi.stubEnv("MELLODIFAI_SIGNUP_OPEN", "1");
  expect(
    await (await getAuthPage(new NextRequest(`${base}/signup`))).text(),
  ).toBe("signup-open-en.html");
  for (const path of ["/login", "/signup"]) {
    for (const origin of ["", "https://example.test"])
      expect((await postAuthPage(request(path, origin))).status).toBe(403);
  }
  expect(service.sendSignupLink).not.toHaveBeenCalled();
  expect(service.sendSignInLink).not.toHaveBeenCalled();
  service.sendSignupLink.mockResolvedValue({ ok: true });
  await postAuthPage(request("/signup?next=%2Flibrary"));
  expect(service.sendSignupLink).toHaveBeenCalledWith(
    "user@example.test",
    "/library",
  );
  expect(service.sendSignInLink).not.toHaveBeenCalled();
});
it("native code verification redirects with GET after a successful POST", async () => {
  service.verifyEmailCode.mockResolvedValue({
    ok: true,
    destination: "/library",
  });
  const req = request("/login?next=%2Flibrary", base, {
    intent: "verify",
    email: "user@example.test",
    code: "123456",
  });
  req.headers.delete("accept");
  const res = await postAuthPage(req);
  expect(service.verifyEmailCode).toHaveBeenCalledWith(
    "user@example.test",
    "123456",
    "/library",
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe("/library");
});

it("rejects unexpected or oversized submissions before contacting auth", async () => {
  const wrong = request("/login");
  wrong.headers.set("content-type", "application/json");
  expect((await postAuthPage(wrong)).status).toBe(415);
  expect(
    (
      await postAuthPage(
        request("/login", base, {
          intent: "send",
          email: "x".repeat(4097),
          code: "",
        }),
      )
    ).status,
  ).toBe(413);
  expect(
    (
      await postAuthPage(
        request("/login", base, {
          intent: "other",
          email: "x@example.test",
          code: "",
        }),
      )
    ).status,
  ).toBe(400);
  expect(service.sendSignInLink).not.toHaveBeenCalled();
});
