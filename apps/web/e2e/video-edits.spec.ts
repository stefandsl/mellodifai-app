import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./auth-fixture";
import {
  E2E_ADMIN_EMAIL,
  getAdminId,
  serviceClient,
  signIn,
  startFakeWorker,
  stopWorker,
} from "./support";

for (const journey of [
  "owner creates a Short and downloads the timeline and subtitles",
  "owner splits, deletes, restores timeline history after reload and downloads the edit",
] as const)
  test(journey, async ({ page, browser, baseURL, accountEmail }) => {
    const db = serviceClient();
    const owner = await getAdminId();
    const project = randomUUID(),
      version = randomUUID(),
      take = randomUUID();
    const root = process.env.RUNNER_TEMP ?? process.env.MELLODIFAI_ROOT;
    if (!root) throw new Error("Missing test workspace");
    const dir = join(root, "projects", project, "it");
    const source = join(dir, "source.mp4");
    const path = `previews/${owner}/${project}/it/source.mp4`;
    const title = "Studio " + project.slice(0, 8);
    const workerId = "edit-" + project;
    let worker: Awaited<ReturnType<typeof startFakeWorker>> | undefined;
    const files = [path];
    try {
      await mkdir(dir, { recursive: true });
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=size=128x72:duration=2",
        "-f",
        "lavfi",
        "-i",
        "anullsrc",
        "-shortest",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        source,
      ]);
      const upload = await db.storage
        .from("previews")
        .upload(path, await readFile(source), { contentType: "video/mp4" });
      if (upload.error) throw upload.error;
      await db
        .from("projects")
        .insert({ id: project, owner_id: owner, topic: title })
        .throwOnError();
      await db
        .from("versions")
        .insert({
          id: version,
          project_id: project,
          owner_id: owner,
          display_title: title,
          lang: "it",
          status: "audio_ready",
        })
        .throwOnError();
      await db
        .from("takes")
        .insert({
          id: take,
          version_id: version,
          owner_id: owner,
          take_number: 1,
          generation: 1,
          audio_preview_path: path,
          lyric_timing: {
            source: "timing",
            lines: [
              { text: "Prima luce", start: 0, end: 0.7 },
              { text: "Sale il sole", start: 1, end: 1.9 },
            ],
          },
        })
        .throwOnError();
      await db
        .from("versions")
        .update({ chosen_take_id: take })
        .eq("id", version)
        .throwOnError();
      await db
        .from("renders")
        .insert({
          owner_id: owner,
          version_id: version,
          kind: "master",
          render_attempt: 1,
          path: source,
          preview_path: path,
        })
        .throwOnError();
      await signIn(page, E2E_ADMIN_EMAIL, "/library");
      await page
        .getByRole("button", {
          name: "Crea video visualizer: " + title,
          exact: true,
        })
        .click();
      page.on("crash", () => console.log("T79 page crashed"));
      page.on("request", (req) => {
        if (req.isNavigationRequest())
          console.log(
            "T79 document request",
            new URL(req.url()).pathname.startsWith("/media/"),
          );
      });
      page.on("console", (msg) => {
        if (
          /^T79 (?:(?:true|false) (?:true|false)|pagehide)$/u.test(msg.text())
        )
          console.log(msg.text());
      });
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame())
          console.log(
            "T79 library",
            new URL(frame.url()).pathname === "/library",
          );
      });
      await page.evaluate(() => {
        window.addEventListener("pagehide", () => console.log("T79 pagehide"));
        let last = "";
        new MutationObserver(() => {
          const state =
            "T79 " +
            !!document.querySelector('[data-testid="video-studio"]') +
            " " +
            !!document.querySelector('a[href*="download=source.mp4"]');
          if (state !== last) console.log(state);
          last = state;
        }).observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
        });
      });
      const dialog = page.getByTestId("video-studio");
      await dialog.getByRole("tab", { name: "Modifica", exact: true }).click();
      if (journey.startsWith("owner splits")) {
        await dialog.getByRole("link", { name: "Montaggio video" }).click();
        const playhead = page
          .getByRole("region", { name: "Sequenza" })
          .getByRole("slider", { name: "Posizione" });
        await expect(playhead).toBeEnabled();
        const preview = await page
          .locator("video[aria-label]")
          .getAttribute("src");
        if (!preview) throw Error("Missing source");
        const response = await page.request.get(preview, {
          headers: { Range: "bytes=0-63" },
        });
        expect(response.status()).toBe(206);
        expect(await response.body()).toEqual(
          (await readFile(source)).subarray(0, 64),
        );
        // Click the midpoint of the two-second source, a timed lyric boundary.
        const box = await playhead.boundingBox();
        if (!box) throw Error("Missing playhead");
        await playhead.click({
          position: { x: box.width / 2, y: box.height / 2 },
        });
        await playhead.press("s");
        const clips = page.getByRole("button", { name: /^Clip \d+$/u });
        await expect(clips).toHaveCount(2);
        await page.getByRole("button", { name: "Elimina clip" }).click();
        await expect(clips).toHaveCount(1);
        await page.getByRole("button", { name: "Annulla modifica" }).click();
        await expect(clips).toHaveCount(2);
        await page.getByRole("button", { name: "Ripeti modifica" }).click();
        await expect(clips).toHaveCount(1);
        await page.reload();
        await expect(clips).toHaveCount(1);
        await expect(
          page.getByRole("button", { name: "Annulla modifica" }),
        ).toBeEnabled();
        await expect(
          page.getByRole("button", { name: "Ripeti modifica" }),
        ).toBeDisabled();
        await page.getByRole("button", { name: "Esporta video" }).click();
        const cancel = page.getByRole("button", {
          name: "Annulla",
          exact: true,
        });
        await expect(cancel).toBeVisible();
        await page.reload();
        await expect(cancel).toBeVisible();
        worker = await startFakeWorker(owner, workerId);
        const timelineDownload = page.waitForEvent("download");
        await page.getByRole("link", { name: "Scarica video" }).click();
        expect((await timelineDownload).suggestedFilename()).toBe("video.mp4");
        return;
      }
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const panel = dialog.getByRole("tabpanel");
        expect(
          await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        for (const name of [
          "Crea Short",
          "Esporta per DaVinci / Premiere",
          "Applica sottotitoli",
        ]) {
          const button = panel.getByRole("button", { name, exact: true });
          await button.scrollIntoViewIfNeeded();
          await expect(button).toBeInViewport();
        }
      }
      await dialog.getByLabel("Dalla riga").selectOption("2");
      await dialog
        .getByRole("button", { name: "Crea Short", exact: true })
        .click();
      await expect(dialog.getByText("In coda", { exact: true })).toBeVisible();

      worker = await startFakeWorker(owner, workerId);
      const short = dialog.getByRole("link", { name: "Scarica video" });
      await expect(short).toHaveAttribute(
        "href",
        /^\/media\/edit-files\/[a-f0-9-]+\?download=video\.mp4$/u,
      );
      // Selecting the interchange export below can replace the Short in the dialog.
      const shortHref = await short.getAttribute("href");
      if (!shortHref) throw new Error("Missing download link");
      const download = page.waitForEvent("download");
      await short.click();
      expect((await download).suggestedFilename()).toBe("video.mp4");
      await dialog
        .getByRole("button", {
          name: "Esporta per DaVinci / Premiere",
          exact: true,
        })
        .click();
      for (const [name, filename] of [
        ["XML", "edit.fcpxml"],
        ["SRT", "edit.srt"],
      ]) {
        const link = dialog.getByRole("link", { name, exact: true });
        const downloaded = page.waitForEvent("download");
        await link.click();
        expect((await downloaded).suggestedFilename()).toBe(filename);
      }
      // In the WebKit trace this assertion passed after SRT, then the second href
      // lookup hung. The open export must survive library refreshes between reads.
      const companion = dialog.locator(
        'a[download][href*="download=source.mp4"]',
      );
      await expect(companion).toHaveAttribute(
        "href",
        /^\/media\/edit-files\//u,
      );
      const sourceHref = await companion.getAttribute("href");
      if (!sourceHref) throw new Error("Missing interchange source link");
      const fullSource = await page.request.get(sourceHref);
      expect(fullSource.ok()).toBe(true);
      expect((await fullSource.body()).equals(await readFile(source))).toBe(
        true,
      );
      const foreign = await browser.newContext({ baseURL });
      try {
        const visitor = await foreign.newPage();
        await signIn(visitor, accountEmail, "/library");
        await expect(
          visitor.getByRole("button", {
            name: "Crea video visualizer: " + title,
          }),
        ).toHaveCount(0);
        expect(
          (await visitor.request.get(shortHref, { maxRedirects: 0 })).status(),
        ).toBe(404);
      } finally {
        await foreign.close();
      }
    } finally {
      if (worker) await stopWorker(worker);
      const { data } = await db
        .from("renders")
        .select("preview_path,subtitle_path,interchange_path")
        .eq("version_id", version);
      for (const row of data ?? [])
        files.push(
          ...[row.preview_path, row.subtitle_path, row.interchange_path].filter(
            Boolean,
          ),
        );
      await db.storage.from("previews").remove([...new Set(files)]);
      await db.from("workers").delete().eq("id", workerId).throwOnError();
      await db.from("projects").delete().eq("id", project).throwOnError();
      await rm(join(root, "projects", project), {
        recursive: true,
        force: true,
      });
    }
  });
