import { expect } from "@playwright/test";
import { AGENTS } from "../../lib/site/nav";
import { edgeTest as test } from "./edge-fixture";

test("visitor directory, social previews and internal links resolve", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  expect((await request.get("/library")).status()).toBe(404);
  expect((await page.goto("/unpublished-page"))?.status()).toBe(404);
  await expect(page.locator("main h1")).toBeVisible();
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const urls = [
    ...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/gu),
  ].map(([, url]) => new URL(url));
  const paths = urls.map((url) => url.pathname);
  const catalog = await request.get("/api/v1/recipes");
  expect(catalog.ok()).toBe(true);
  const { recipes } = (await catalog.json()) as {
    recipes: { slug: string; mediaUrls: { cover: string } }[];
  };
  expect(paths).toEqual(
    expect.arrayContaining([
      "/",
      "/login",
      "/desktop",
      "/agents",
      "/pricing",
      "/changelog",
      "/recipes",
      ...recipes.map((recipe) => `/recipes/${recipe.slug}`),
    ]),
  );
  expect(paths).not.toContain("/create");
  const robots = await request.get("/robots.txt");
  expect(await robots.text()).toContain(
    `Sitemap: ${urls[0].origin}/sitemap.xml`,
  );
  const directory = await request.get("/llms.txt");
  const markdown = await directory.text();
  for (const url of urls) expect(markdown).toContain(`(${url.href})`);

  const checked = new Map<string, Set<string>>();
  for (const path of [
    ...paths,
    "/recipes?view=grid",
    ...AGENTS.map((agent) => `/agents?agent=${agent}`),
  ]) {
    expect((await page.goto(path))?.status(), path).toBe(200);
    expect(new URL(page.url()).pathname).toBe(path.split("?")[0]);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      await page.title(),
    );
    if (path === "/login")
      await expect(page).toHaveTitle(
        /^(Sign in to the studio|Accedi allo studio) \| MellodifAI$/u,
      );
    const image = new URL(
      (await page
        .locator('meta[property="og:image"]')
        .getAttribute("content")) ?? "",
    );
    expect(image.origin).toBe(urls[0].origin);
    const recipe = recipes.find((item) => path === `/recipes/${item.slug}`);
    expect(image.pathname).toBe(
      recipe?.mediaUrls.cover ?? "/brand/mellodifai-logo.png",
    );
    const links = await page.locator("a[href]").evaluateAll((anchors) =>
      anchors.flatMap((anchor) => {
        const link = new URL((anchor as HTMLAnchorElement).href);
        return link.origin === location.origin
          ? [link.pathname + link.search + link.hash]
          : [];
      }),
    );
    for (const link of [...links, image.pathname]) {
      const url = new URL(link, page.url());
      const target = url.pathname + url.search;
      let ids = checked.get(target);
      if (!ids) {
        const res = await request.get(target);
        expect(res.status(), `${path} -> ${target}`).toBe(200);
        const html = res.headers()["content-type"]?.includes("text/html")
          ? await res.text()
          : "";
        ids = new Set(
          await page.evaluate((source) => {
            const doc = new DOMParser().parseFromString(source, "text/html");
            return Array.from(doc.querySelectorAll("[id]"), (node) => node.id);
          }, html),
        );
        await res.dispose();
        checked.set(target, ids);
      }
      if (url.hash)
        expect(ids, `${path} -> ${link}`).toContain(
          decodeURIComponent(url.hash.slice(1)),
        );
    }
  }
});
