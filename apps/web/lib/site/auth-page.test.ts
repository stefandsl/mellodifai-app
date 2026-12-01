// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getAuthPage, postAuthPage } from "./auth-page";

const service = vi.hoisted(() => ({
  sendSignInLink: vi.fn(),
  sendSignupLink: vi.fn(),
  verifyEmailCode: vi.fn(),
}));
const staticSite = vi.hoisted(() => ({
  lang: "en" as "en" | "it",
  body: null as string | null,
}));
vi.mock("@/lib/auth-email", () => service);
vi.mock("./serve-static-site", () => ({
  getRequestLocale: () => staticSite.lang,
  serveStaticAsset: async (_request: NextRequest, name: string) =>
    new Response(staticSite.body ?? name),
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
  staticSite.lang = "en";
  staticSite.body = null;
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

it("offers 'Apri MellodifAI dal desktop' instead of an email form on the desktop stack", async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  staticSite.lang = "it";
  staticSite.body =
    '<main><p data-auth-subtitle="true">Accedi con il link o il codice ricevuto via email.</p><form method="post" data-auth-form="true"><input id="email" /><button type="submit">Invia</button></form></main>';
  const html = await (
    await getAuthPage(new NextRequest(`${base}/login?next=%2Flibrary`))
  ).text();
  expect(html).toContain("Apri MellodifAI dal desktop");
  expect(html).not.toContain('data-auth-form="true"');
  expect(html).not.toContain("ricevuto via email");
  expect(html).toContain('href="/library"');

  const post = await postAuthPage(request("/login"));
  expect(post.status).toBe(200);
  const body = (await post.json()) as { notice: string };
  expect(body.notice).toContain("collegamento MellodifAI");
  expect(service.sendSignInLink).not.toHaveBeenCalled();
});
