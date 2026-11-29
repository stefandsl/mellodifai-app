import { expect, test } from "@playwright/test";
import { AGENTS } from "../../lib/site/nav";

test("visitor directory, social previews and internal links resolve", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const urls = [
    ...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/gu),
  ].map(([, url]) => new URL(url));
  const paths = urls.map((url) => url.pathname);
  const catalog = await request.get("/api/v1/recipes");
  expect(catalog.ok()).toBe(true);
  const { recipes } = (await catalog.json()) as { recipes: { slug: string }[] };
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

  const checked = new Set<string>();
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
    const image = new URL(
      (await page
        .locator('meta[property="og:image"]')
        .getAttribute("content")) ?? "",
    );
    expect(image.origin).toBe(urls[0].origin);
    const links = await page.locator("a[href]").evaluateAll((anchors) =>
      anchors.flatMap((anchor) => {
        const link = new URL((anchor as HTMLAnchorElement).href);
        return link.origin === location.origin
          ? [link.pathname + link.search]
          : [];
      }),
    );
    for (const link of [...links, image.pathname]) {
      if (checked.has(link)) continue;
      const res = await request.get(link);
      expect(res.status(), `${path} -> ${link}`).toBe(200);
      await res.dispose();
      checked.add(link);
    }
  }
});
