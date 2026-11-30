import { expect, test } from "@playwright/test";
import { signIn } from "./support";

test("native document navigation during a library refresh", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/library");
  await page.getByRole("link", { name: "Cestino", exact: true }).waitFor();
  const seen = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const paths: string[] = [];
  page.on("request", (req) => {
    if (req.isNavigationRequest())
      paths.push(`document ${new URL(req.url()).pathname}`);
  });
  page.on("requestfailed", (req) => {
    if (new URL(req.url()).pathname === "/library")
      paths.push(`failed library ${req.resourceType()}`);
  });
  page.on("console", (msg) => {
    if (msg.text().includes("Falling back to browser navigation"))
      paths.push("Next MPA fallback");
  });
  await page.route(
    (url) => url.pathname === "/library",
    async (route) => {
      if (
        (route.request().headers().rsc !== "1" &&
          !route.request().headers()["next-action"]) ||
        route.request().headers()["next-router-prefetch"]
      )
        return route.continue();
      paths.push(`library refresh ${route.request().method()}`);
      seen.resolve();
      await held.promise;
      await route.continue().catch(() => {});
    },
  );
  await page.route(
    (url) => url.pathname === "/create",
    async (route) => {
      if (route.request().isNavigationRequest()) {
        await new Promise((r) => setTimeout(r, 600));
        held.resolve();
      }
      await route.continue().catch(() => {});
    },
  );
  // A plain anchor uses the browser's document loader, like a bookmark.
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "/create";
    a.textContent = "Apri segnalibro";
    document.body.prepend(a);
    a.style.cssText = "position:fixed;z-index:99999;top:0;left:0";
  });
  try {
    await seen.promise;
    await page.getByRole("link", { name: "Apri segnalibro" }).click();
    await expect(page).toHaveURL(/\/create$/u, { timeout: 5000 });
    await expect(
      page.getByRole("form", { name: "Crea canzone" }),
    ).toBeVisible();
    expect(paths).not.toContain("document /library");
  } finally {
    held.resolve();
    await test.info().attach("document navigation", {
      body: paths.join("\n"),
      contentType: "text/plain",
    });
  }
});
