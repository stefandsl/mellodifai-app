import { expect, type Page, type Request, test } from "@playwright/test";
import { getAdminId, serviceClient, signIn } from "./support";

test("native document navigation during a library refresh", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/library");
  await page.getByRole("link", { name: "Cestino", exact: true }).waitFor();
  await clickDuringRefresh(page, "/library");
});

test("native document navigation during a project timeline refresh", async ({
  page,
}) => {
  const db = serviceClient();
  const owner = await getAdminId();
  const project = await db
    .from("projects")
    .insert({ owner_id: owner, topic: "Navigation" })
    .select("id")
    .single()
    .throwOnError();
  const path = `/projects/${project.data.id}`;
  try {
    const version = await db
      .from("versions")
      .insert({
        owner_id: owner,
        project_id: project.data.id,
        lang: "it",
        status: "drafting",
      })
      .select("id")
      .single()
      .throwOnError();
    await signIn(page);
    await page.goto(path);
    await clickDuringRefresh(page, path, async () => {
      await db
        .from("versions")
        .update({
          status: "lyrics_review",
          lyric_pack: {
            title: "Navigation",
            lyrics: "Una riga di prova",
            style: "Pop",
          },
        })
        .eq("id", version.data.id)
        .throwOnError();
    });
  } finally {
    await db.from("projects").delete().eq("id", project.data.id).throwOnError();
  }
});

for (const recovery of ["queued", "one-shot", "timeout"] as const) {
  const queued = recovery !== "one-shot";
  const title =
    recovery === "timeout"
      ? "timeout during a pending project timeline refresh runs the queued refresh once"
      : `client navigation recovers a ${recovery} timeline refresh`;
  test(title, async ({ page }) => {
    const db = serviceClient();
    const owner = await getAdminId();
    const project = await db
      .from("projects")
      .insert({ owner_id: owner, topic: "ClientNavRefresh" })
      .select("id")
      .single()
      .throwOnError();
    const path = `/projects/${project.data.id}`;
    try {
      const version = await db
        .from("versions")
        .insert({
          owner_id: owner,
          project_id: project.data.id,
          lang: "it",
          status: "drafting",
        })
        .select("id")
        .single()
        .throwOnError();
      const job = await db
        .from("jobs")
        .insert({
          owner_id: owner,
          version_id: version.data.id,
          stage: "draft_lyrics",
          status: "queued",
          idempotency_key: `r1-client-nav:${version.data.id}`,
        })
        .select("id")
        .single()
        .throwOnError();

      await signIn(page);
      await page.goto(path);

      const firstRefreshSeen = Promise.withResolvers<void>();
      const releaseFirstRefresh = Promise.withResolvers<void>();
      const secondStatusPolled = Promise.withResolvers<void>();
      const libraryRefreshSeen = Promise.withResolvers<void>();
      let projectActionCount = 0;
      let libraryActionCount = 0;

      if (!queued) {
        // After the one observed transition, prevent timeline and feed polls
        // from supplying another refresh that could mask a lost retry.
        await page.route(/\/rest\/v1\/(?:versions|jobs)(?:\?|$)/u, (route) =>
          projectActionCount > 0 && route.request().method() === "GET"
            ? route.abort("aborted")
            : route.continue(),
        );
      }

      const started = Date.now();
      const timeline: string[] = [];
      const record = (event: string) => {
        timeline.push(`${Date.now() - started}ms ${event}`);
      };
      page.on("console", (message) => {
        if (message.text().startsWith("r1:")) record(message.text());
      });
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame())
          record(`commit ${new URL(frame.url()).pathname}`);
      });
      const logRequest = (event: string, req: Request) => {
        const pathname = new URL(req.url()).pathname;
        if (pathname !== path && pathname !== "/library") return;
        const headers = req.headers();
        record(
          `${event} ${pathname} ${req.method()} ${headers.rsc === "1" ? "RSC" : ""} ${headers["next-router-prefetch"] ? "prefetch" : ""}`,
        );
      };
      page.on("request", (req) => logRequest("request", req));
      page.on("requestfinished", (req) => logRequest("finished", req));
      page.on("requestfailed", (req) => logRequest("failed", req));
      await page.evaluate(() => {
        for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
          document.addEventListener(
            type,
            (event) => {
              const path = event
                .composedPath()
                .map((node) =>
                  node instanceof Element
                    ? node.tagName +
                      "#" +
                      node.id +
                      "." +
                      node.className +
                      (node.getAttribute("href") ?? "")
                    : node.constructor.name,
                );
              const { clientX, clientY } = event as MouseEvent;
              console.info(
                "r1:" + type + " " + JSON.stringify({ clientX, clientY, path }),
              );
            },
            true,
          );
        }
      });

      page.on("response", async (res) => {
        if (
          res.request().method() === "GET" &&
          res.url().includes("/rest/v1/versions") &&
          res.url().includes(version.data.id)
        ) {
          const text = await res.text().catch(() => "");
          if (text.includes('"lyrics_review"')) secondStatusPolled.resolve();
        }
      });

      await page.route(
        (url) => url.pathname === path,
        async (route) => {
          if (!route.request().headers()["next-action"])
            return route.continue();
          projectActionCount += 1;
          if (projectActionCount === 1) {
            firstRefreshSeen.resolve();
            await releaseFirstRefresh.promise;
            await route.abort("aborted").catch(() => {});
            return;
          }
          await route.continue().catch(() => {});
        },
      );

      await page.route(
        (url) => url.pathname === "/library",
        async (route) => {
          if (route.request().headers()["next-action"]) {
            libraryActionCount += 1;
            libraryRefreshSeen.resolve();
          }
          await route.continue().catch(() => {});
        },
      );

      try {
        if (queued) {
          await db
            .from("versions")
            .update({ status: "song_queued" })
            .eq("id", version.data.id)
            .throwOnError();
          await firstRefreshSeen.promise;
        }

        // Without the intermediate transition, there is no queued follow-up.
        await db
          .from("jobs")
          .update({ status: "done" })
          .eq("id", job.data.id)
          .throwOnError();
        await db
          .from("versions")
          .update({
            status: "lyrics_review",
            lyric_pack: {
              title: "Recovered timeline",
              lyrics: "Una riga di prova",
              style: "Pop",
            },
          })
          .eq("id", version.data.id)
          .throwOnError();
        await secondStatusPolled.promise;
        await firstRefreshSeen.promise;
        expect(projectActionCount).toBe(1);

        if (recovery === "timeout") {
          // Keep the first route held. Only cancellation by the app can advance
          // the router on this page and send the pending action to the server.
          await expect(
            page.getByRole("heading", {
              name: "Recovered timeline",
              exact: true,
            }),
          ).toBeVisible();
          expect(projectActionCount).toBe(2);
          await expect(page).toHaveURL(new RegExp(`${path}$`, "u"));
          return;
        }

        // The client navigation must commit while the original request remains held.
        const library = page.getByRole("link", {
          name: "Libreria",
          exact: true,
        });
        await expect(library).toBeVisible();
        record(
          await library.evaluate((link) => {
            const rect = link.getBoundingClientRect();
            const x = rect.x + rect.width / 2;
            const y = rect.y + rect.height / 2;
            const hit = document.elementFromPoint(x, y);
            return (
              "r1:centre " +
              JSON.stringify({
                x,
                y,
                tag: hit?.tagName,
                href: hit?.closest("a")?.getAttribute("href"),
                className: hit?.className,
                scale: devicePixelRatio,
                scrollY,
              })
            );
          }),
        );
        await library.click();
        await expect(page).toHaveURL(/\/library$/u);

        releaseFirstRefresh.resolve();
        await libraryRefreshSeen.promise;
        expect(libraryActionCount).toBe(1);
        await expect(page).toHaveURL(/\/library$/u);
        await expect(
          page.getByRole("heading", { name: "Libreria", exact: true }),
        ).toBeVisible();
      } catch (error) {
        console.info(timeline.join("\n"));
        throw error;
      } finally {
        releaseFirstRefresh.resolve();
      }
    } finally {
      await db
        .from("projects")
        .delete()
        .eq("id", project.data.id)
        .throwOnError();
    }
  });
}

async function clickDuringRefresh(
  page: Page,
  path: string,
  trigger?: () => Promise<void>,
) {
  const seen = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const paths: string[] = [];
  page.on("request", (req) => {
    if (req.isNavigationRequest())
      paths.push(`document ${new URL(req.url()).pathname}`);
  });
  page.on("requestfailed", (req) => {
    if (new URL(req.url()).pathname === path)
      paths.push(`failed refresh ${req.resourceType()}`);
  });
  page.on("console", (msg) => {
    if (msg.text().includes("Falling back to browser navigation"))
      paths.push("Next MPA fallback");
  });
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (
        (route.request().headers().rsc !== "1" &&
          !route.request().headers()["next-action"]) ||
        route.request().headers()["next-router-prefetch"]
      )
        return route.continue();
      paths.push(`refresh ${route.request().method()}`);
      seen.resolve();
      await held.promise;
      await route.abort("aborted").catch(() => {});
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
    await trigger?.();
    await seen.promise;
    await page.getByRole("link", { name: "Apri segnalibro" }).click();
    await expect(page).toHaveURL(/\/create$/u, { timeout: 5000 });
    await expect(
      page.getByRole("form", { name: "Crea canzone" }),
    ).toBeVisible();
    expect(paths).not.toContain(`document ${path}`);
    expect(paths).toContain("refresh POST");
  } finally {
    held.resolve();
    await test.info().attach("document navigation", {
      body: paths.join("\n"),
      contentType: "text/plain",
    });
  }
}
