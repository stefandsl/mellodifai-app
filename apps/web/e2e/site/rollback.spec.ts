import { type APIRequestContext, expect, test } from "@playwright/test";
import { probeSiteSwitch } from "../../../../ops/lib/site-switch-probe";
import { edgeTest } from "./edge-fixture";

const vary =
  "rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch";
const html = [
  200,
  null,
  "private, no-cache",
  `${vary}, Cookie, Accept-Encoding`,
];
const privateCache = "private, no-cache, no-store, max-age=0, must-revalidate";
const missing = [404, null, privateCache, `${vary}, Accept-Encoding`];
const discovery = ["/robots.txt", "/sitemap.xml", "/llms.txt"];

edgeTest(
  "disabling the production edge restores the main allowlist",
  async ({ request, baseURL }, testInfo) => {
    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    const pages = [
      ...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/gu),
    ].map(([, url]) => new URL(url).pathname);
    const previous = process.env.MDF_PUBLIC_SITE;
    try {
      const webOrigin = testInfo.project.use.baseURL;
      if (!webOrigin || !baseURL) throw new Error("Missing site test origin");
      expect(await probeSiteSwitch(webOrigin, baseURL)).toEqual({
        web: "on",
        edge: "on",
        ok: true,
      });
      process.env.MDF_PUBLIC_SITE = "0";
      expect(await probeSiteSwitch(webOrigin, baseURL)).toEqual({
        web: "on",
        edge: "off",
        ok: false,
      });
      if (process.env.SITE_ROLLBACK_PORT)
        expect(
          await probeSiteSwitch(
            `http://127.0.0.1:${process.env.SITE_ROLLBACK_PORT}`,
            baseURL,
          ),
        ).toEqual({ web: "off", edge: "off", ok: true });
      for (const path of [
        ...pages,
        ...discovery,
        "/create",
        "/library",
        "/site/brand-mark.png",
      ]) {
        for (const method of ["GET", "HEAD"]) {
          const actual = await responseContract(
            request,
            new URL(path, baseURL),
            method,
          );
          if (path === "/login" || path === "/signup")
            expect(actual).toEqual([200, null, "private, no-store", html[3]]);
          else if (path === "/site/brand-mark.png" && method === "GET")
            expect(actual).toEqual([200, null, "public, max-age=0", null]);
          else
            expect(actual, `${method} ${path}`).toEqual([
              404,
              null,
              null,
              null,
            ]);
        }
      }
    } finally {
      if (previous === undefined) delete process.env.MDF_PUBLIC_SITE;
      else process.env.MDF_PUBLIC_SITE = previous;
    }
  },
);

async function responseContract(
  request: APIRequestContext,
  url: URL,
  method: string,
) {
  const response = await request.fetch(url.href, {
    method,
    headers: { accept: "text/html" },
    maxRedirects: 0,
  });
  if (method === "HEAD") expect(await response.body()).toHaveLength(0);
  const headers = response.headers();
  const location = headers.location && new URL(headers.location, url);
  const contract = [
    response.status(),
    location ? location.pathname + location.search : null,
    headers["cache-control"] ?? null,
    headers.vary ?? null,
  ];
  await response.dispose();
  return contract;
}

test("rollback preserves the main HTTP contract for every published route", async ({
  request,
  baseURL,
}) => {
  test.skip(
    !process.env.SITE_ROLLBACK_PORT,
    "Requires the paired production webServer",
  );
  const off = `http://127.0.0.1:${process.env.SITE_ROLLBACK_PORT}`;
  const document = await request.get("/site/not-found", {
    headers: { "accept-language": "en" },
  });
  expect(document.status()).toBe(404);
  const publicHtml = await document.text();
  expect(publicHtml).toContain("site-not-found");
  for (const path of ["/api/v1/unknown", "/.well-known/unknown"]) {
    const skipped = await request.get(new URL(path, off).href, {
      headers: { "x-mdf-public-document": "1", "accept-language": "en" },
    });
    expect(skipped.status(), path).toBe(404);
    expect(await skipped.text(), path).not.toBe(publicHtml);
  }
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const pages = [
    ...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/gu),
  ].map(([, url]) => new URL(url).pathname);
  // Measured against next start on main d11b254 with redirects disabled.
  const contracts = new Map(pages.map((path) => [path, html]));
  for (const path of ["/login", "/signup"])
    contracts.set(path, [200, null, "private, no-store", html[3]]);
  for (const path of pages.filter((p) => p.startsWith("/recipes/"))) {
    contracts.set(`${path}/try`, [
      307,
      `/create?recipe=${path.split("/").pop()}`,
      "private, no-cache",
      `${vary}, Cookie`,
    ]);
  }
  for (const path of ["/create", "/library"])
    contracts.set(path, [
      307,
      "/login",
      privateCache,
      `${vary}, Accept-Encoding`,
    ]);
  for (const path of [...discovery, "/site/not-found", "/unpublished-page"])
    contracts.set(path, missing);
  for (const path of ["/site/brand-mark.png", "/brand/mellodifai-logo.png"])
    contracts.set(path, [200, null, "public, max-age=0", null]);
  contracts.set("/recipes.md", [
    200,
    null,
    "public, max-age=60, stale-while-revalidate=300",
    `${vary}, Accept-Encoding`,
  ]);
  for (const [path, main] of contracts) {
    for (const method of ["GET", "HEAD"]) {
      const disabled = await responseContract(
        request,
        new URL(path, off),
        method,
      );
      expect(disabled, `${method} ${path} off`).toEqual(main);
      const enabled = await responseContract(
        request,
        new URL(path, baseURL),
        method,
      );
      if (discovery.includes(path)) expect(enabled[0], path).toBe(200);
      else if (main === missing) expect(enabled[0], path).toBe(404);
      else expect(enabled, `${method} ${path} on`).toEqual(disabled);
    }
  }
});
