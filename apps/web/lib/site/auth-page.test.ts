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

it("offers 'Apri MellodifAI dal desktop' without repeating the subtitle and blocks open redirects", async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  staticSite.lang = "it";
  staticSite.body =
    '<main><p data-auth-subtitle="true">Accedi con il link o il codice ricevuto via email.</p><form method="post" data-auth-form="true"><input id="email" /><button type="submit">Invia</button></form></main>';
  const html = await (
    await getAuthPage(new NextRequest(`${base}/login?next=%2Flibrary`))
  ).text();
  const subtitle = /data-auth-subtitle="true">([^<]+)</u.exec(html)?.[1] ?? "";
  const boxTitle = /class="auth-desktop-title">([^<]+)</u.exec(html)?.[1] ?? "";
  expect(boxTitle).toBe("Apri MellodifAI dal desktop");
  expect(subtitle).toBeTruthy();
  expect(subtitle).not.toBe(boxTitle);
  expect(html).not.toContain('data-auth-form="true"');
  expect(html).not.toContain("ricevuto via email");
  expect(html).toContain('href="/library"');

  const post = await postAuthPage(request("/login"));
  expect(post.status).toBe(200);
  const body = (await post.json()) as { notice: string };
  expect(body.notice).toContain("collegamento MellodifAI");
  expect(service.sendSignInLink).not.toHaveBeenCalled();
});

it("rejects non-same-origin destinations in the desktop retry link (Finding 5)", async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  staticSite.lang = "it";
  staticSite.body =
    '<main><p data-auth-subtitle="true">Sub</p><form method="post" data-auth-form="true"></form></main>';
  const unsafeTargets = [
    "/\\evil.example",
    "/%5Cevil.example",
    "/%5cevil.example",
    "//evil.example",
    "/%09/evil.example",
    "/%2f/evil.example",
    "/%2Fevil.example",
    "https://evil.example",
    "javascript:alert(1)",
  ];
  for (const target of unsafeTargets) {
    const url = `${base}/login?next=${encodeURIComponent(target)}`;
    const html = await (await getAuthPage(new NextRequest(url))).text();
    const href = /class="auth-desktop-retry" href="([^"]+)"/u.exec(html)?.[1];
    expect(href, `expected /create for ${target}`).toBe("/create");
  }
});

it("shows the real cause and a working code fallback when the desktop one-time link fails (Finding 1)", async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  staticSite.lang = "it";
  staticSite.body =
    '<main><p data-auth-subtitle="true">Sub</p><form method="post" data-auth-form="true"><input id="email" /><button type="submit">Invia</button></form></main>';

  const failedHtml = await (
    await getAuthPage(
      new NextRequest(`${base}/login?desktop_error=link-failed`),
    )
  ).text();
  expect(failedHtml).toContain("Link di accesso automatico non riuscito");
  expect(failedHtml).toContain("Ferma MellodifAI");
  expect(failedHtml).toContain('data-auth-form="true"');
  expect(failedHtml).toContain("http://127.0.0.1:46324");
  expect(failedHtml).not.toContain("Apri MellodifAI dal desktop");

  service.sendSignInLink.mockResolvedValue({ ok: true });
  const fallbackPost = await postAuthPage(
    request("/login?desktop_error=link-failed", base, {
      intent: "send",
      email: "owner@example.test",
      code: "",
    }),
  );
  expect(fallbackPost.status).toBe(200);
  expect(service.sendSignInLink).toHaveBeenCalledWith("owner@example.test", "");

  const noOwnerHtml = await (
    await getAuthPage(new NextRequest(`${base}/login?desktop_error=no-owner`))
  ).text();
  expect(noOwnerHtml).toContain("Manca l&#39;account".replace("&#39;", "'"));
  expect(noOwnerHtml).toContain("programma di installazione");
  expect(noOwnerHtml).not.toContain("Apri MellodifAI dal desktop");
  expect(noOwnerHtml).not.toContain('data-auth-form="true"');
});

it("reads the desktop Mailpit port from the shared stack table instead of a literal (Finding 5)", async () => {
  const { ENV_TABLE } = await import("../../../../ops/lib/envs");
  const { DESKTOP_MAILPIT_PORT } = await import(
    "../../../../ops/lib/auth-origins"
  );
  expect(DESKTOP_MAILPIT_PORT).toBe(ENV_TABLE.desktop.ports.inbucket);

  vi.stubEnv("MDF_DESKTOP", "1");
  staticSite.lang = "it";
  staticSite.body =
    '<main><p data-auth-subtitle="true">Sub</p><form method="post" data-auth-form="true"><input id="email" /></form></main>';
  const defaultHtml = await (
    await getAuthPage(
      new NextRequest(`${base}/login?desktop_error=link-failed`),
    )
  ).text();
  expect(defaultHtml).toContain(
    `http://127.0.0.1:${ENV_TABLE.desktop.ports.inbucket}`,
  );

  // Changing the shared stack table port must change the rendered Mailpit URL.
  vi.resetModules();
  vi.doMock("../../../../ops/lib/auth-origins", async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("../../../../ops/lib/auth-origins")>();
    return { ...actual, DESKTOP_MAILPIT_PORT: 46999 };
  });
  try {
    const { getAuthPage: reloadedGetAuthPage } = await import("./auth-page");
    const overriddenHtml = await (
      await reloadedGetAuthPage(
        new NextRequest(`${base}/login?desktop_error=link-failed`),
      )
    ).text();
    expect(overriddenHtml).toContain("http://127.0.0.1:46999");
    expect(overriddenHtml).not.toContain("http://127.0.0.1:46324");
  } finally {
    vi.doUnmock("../../../../ops/lib/auth-origins");
    vi.resetModules();
  }
});

it("shows the registration switch on hosted login only", async () => {
  staticSite.body =
    '<footer><a href="/terms">Terms</a><a href="/signup" data-auth-switch="true">Registrati</a></footer>';
  for (const desktop of ["0", "1"]) {
    vi.stubEnv("MDF_DESKTOP", desktop);
    const html = await (
      await getAuthPage(new NextRequest(base + "/login?next=%2Flibrary"))
    ).text();
    expect(html.includes("Registrati")).toBe(desktop === "0");
    expect(html).toContain('href="/terms"');
  }
});
