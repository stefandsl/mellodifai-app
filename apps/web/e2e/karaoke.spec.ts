import { mkdir } from "node:fs/promises";
import { test as base, expect, type Page } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import { screenshotDir, serviceClient } from "./support";

const shots = screenshotDir();

function wav(seconds: number) {
  const samples = seconds * 8000;
  const audio = Buffer.alloc(44 + samples * 2);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(samples * 2, 40);
  return audio;
}

type KaraokeSong = {
  db: ReturnType<typeof serviceClient>;
  owner: string;
  path: string;
  title: string;
  versionId: string;
  takeId: string;
};

const test = base.extend<{ song: KaraokeSong }>({
  song: async ({ page, baseURL }, use) => {
    if (!baseURL) throw new Error("E2E base URL required");
    const db = serviceClient();
    const title = `Karaoke E2E ${Date.now()}`;
    const email = `karaoke-e2e-${Date.now()}@mellodifai.test`;
    const allowlist = await db.from("admin_allowlist").insert({ email });
    if (allowlist.error) throw allowlist.error;
    let owner: string | undefined;
    let path: string | undefined;
    try {
      const password = `karaoke-${Date.now()}-test-password`;
      const user = await db.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (user.error || !user.data.user)
        throw user.error ?? new Error("E2E user missing");
      owner = user.data.user.id;
      const profile = await db
        .from("profiles")
        .upsert({ id: owner, email, role: "admin" });
      if (profile.error) throw profile.error;
      let cookies: { name: string; value: string }[] = [];
      const auth = createServerClient(
        process.env.SUPABASE_URL ?? "",
        process.env.SUPABASE_ANON_KEY ?? "",
        {
          cookies: {
            getAll: () => cookies,
            setAll: (entries) => {
              cookies = entries.map(({ name, value }) => ({ name, value }));
            },
          },
        },
      );
      const signed = await auth.auth.signInWithPassword({ email, password });
      if (signed.error) throw signed.error;
      await page.context().addCookies(
        cookies.map(({ name, value }) => ({
          name,
          value,
          url: baseURL,
        })),
      );
      await page.addInitScript(() => {
        const log: unknown[] = [];
        (window as unknown as { __audioDiag: unknown[] }).__audioDiag = log;
        const origPlay = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function (this: HTMLAudioElement) {
          log.push({
            ev: "play-call",
            t: Math.round(performance.now()),
            ct: this.currentTime,
            rs: this.readyState,
            src: this.src.slice(-24),
          });
          const promise = origPlay.call(this);
          promise.then(
            () =>
              log.push({
                ev: "play-ok",
                t: Math.round(performance.now()),
                ct: this.currentTime,
              }),
            (err: unknown) =>
              log.push({
                ev: "play-err",
                t: Math.round(performance.now()),
                name: (err as Error)?.name,
                msg: (err as Error)?.message,
              }),
          );
          return promise;
        };
        for (const ev of [
          "loadedmetadata",
          "playing",
          "pause",
          "ended",
          "error",
        ]) {
          document.addEventListener(
            ev,
            (event) => {
              const el = event.target;
              if (el instanceof HTMLAudioElement) {
                log.push({
                  ev,
                  t: Math.round(performance.now()),
                  ct: Math.round(el.currentTime * 1000) / 1000,
                  paused: el.paused,
                  ended: el.ended,
                  errCode: el.error?.code ?? null,
                  errMsg: el.error?.message ?? null,
                  src: el.src.slice(-24),
                });
              }
            },
            true,
          );
        }
      });
      const project = await db
        .from("projects")
        .insert({ owner_id: owner, topic: title })
        .select("id")
        .single();
      if (project.error) throw project.error;
      const version = await db
        .from("versions")
        .insert({
          owner_id: owner,
          project_id: project.data.id,
          lang: "it",
          status: "audio_ready",
          display_title: title,
          lyric_pack: {
            title,
            lyrics:
              "[Strofa]\n  La luna splende  \nCammino nella notte\n[Ritornello]\nQuesta è una frase lunga che deve andare a capo senza uscire dalla finestra",
          },
        })
        .select("id")
        .single();
      if (version.error) throw version.error;
      path = `previews/${owner}/${project.data.id}/it/karaoke-e2e.wav`;
      const upload = await db.storage
        .from("previews")
        .upload(path, wav(60), { contentType: "audio/wav" });
      if (upload.error) throw upload.error;
      const silent = await db.from("takes").insert({
        owner_id: owner,
        version_id: version.data.id,
        generation: 1,
        take_number: 1,
        lyrics: "These are not the playing lyrics",
      });
      if (silent.error) throw silent.error;
      const take = await db
        .from("takes")
        .insert({
          owner_id: owner,
          version_id: version.data.id,
          generation: 1,
          take_number: 2,
          audio_preview_path: path,
          lyric_timing: {
            source: "whisper",
            lines: [
              {
                text: "La luna splende",
                start: 0,
                end: 3,
                words: [
                  { word: "La", start: 0, end: 1 },
                  { word: "luna", start: 1, end: 2 },
                  { word: "splende", start: 2, end: 3 },
                ],
              },
              {
                text: "Questa è una frase lunga che deve andare a capo senza uscire dalla finestra",
                start: 6,
                end: 11,
              },
            ],
          },
        })
        .select("id")
        .single();
      if (take.error) throw take.error;
      await use({
        db,
        owner,
        path,
        title,
        versionId: version.data.id,
        takeId: take.data.id,
      });
    } finally {
      await Promise.all([
        path && db.storage.from("previews").remove([path]),
        owner && db.auth.admin.deleteUser(owner),
        db.from("admin_allowlist").delete().eq("email", email),
      ]);
    }
  },
});

async function openPausedKaraoke(page: Page, title: string) {
  await page.getByRole("button", { name: `Riproduci: ${title}` }).click();
  const audio = page.locator("audio");
  await expect(audio).toHaveJSProperty("duration", 60);
  await expect(audio).toHaveJSProperty("paused", false);
  await expect
    .poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Testo" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(title, { exact: false })).toBeVisible();
  const pause = dialog.getByRole("button", { name: "Pausa", exact: true });
  try {
    await pause.click({ timeout: 10_000 });
  } catch (error) {
    const diag = await page.evaluate(() => {
      const el = document.querySelector("audio");
      const buttons = Array.from(
        document.querySelectorAll('[role="dialog"] button'),
      ).map((b) => ({
        label: b.getAttribute("aria-label"),
        text: b.textContent?.trim(),
        disabled: (b as HTMLButtonElement).disabled,
      }));
      const toasts = Array.from(
        document.querySelectorAll("[data-sonner-toast]"),
      ).map((t) => t.textContent?.trim());
      return {
        paused: el?.paused,
        ended: el?.ended,
        currentTime: el?.currentTime,
        duration: el?.duration,
        readyState: el?.readyState,
        networkState: el?.networkState,
        error: el?.error?.code ?? null,
        errorMessage: el?.error?.message ?? null,
        audioDiag:
          (window as unknown as { __audioDiag?: unknown[] }).__audioDiag ?? [],
        buttons,
        toasts,
      };
    });
    throw new Error(
      `Failed to click Pausa in karaoke dialog (${JSON.stringify(diag)}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  await expect(
    dialog.getByRole("button", { name: "Riproduci", exact: true }),
  ).toBeVisible();
  await expect(audio).toHaveJSProperty("paused", true);
  return dialog;
}

test("timed lyrics follow playback, seek by line, and fit both desktop and mobile", {
  tag: "@audio-output",
}, async ({ page, song }) => {
  await page.goto("/library");
  const dialog = await openPausedKaraoke(page, song.title);

  await expect(
    dialog.getByText("These are not the playing lyrics"),
  ).toHaveCount(0);
  await expect(dialog.getByText("Ritornello")).toBeVisible();
  // Start the timing assertions at the first line after the dialog is ready.
  // Opening it on a busy runner can consume the whole first word window.
  await dialog.getByRole("button", { name: "La luna splende" }).click();
  await dialog.getByRole("button", { name: "Riproduci", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "La luna splende" }),
  ).toHaveAttribute("aria-current", "true");
  await expect(dialog.getByText("luna", { exact: true })).toHaveClass(
    /text-\[var\(--brand\)\]/,
  );
  await expect(
    dialog.getByRole("button", { name: "Cammino nella notte" }),
  ).toHaveAttribute("aria-current", "true");
  await dialog.getByRole("button", { name: "Pausa" }).click();
  await dialog.getByRole("button", { name: "Cammino nella notte" }).click();
  await expect(
    dialog.getByRole("button", { name: "Cammino nella notte" }),
  ).toHaveAttribute("aria-current", "true");
  await dialog
    .getByRole("button", { name: /Questa è una frase lunga/u })
    .click();
  await expect(
    dialog.getByRole("button", { name: /Questa è una frase lunga/u }),
  ).toHaveAttribute("aria-current", "true");
  await mkdir(shots, { recursive: true });
  for (const [width, height] of [
    [1440, 900],
    [1360, 600],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(dialog).toBeVisible();
    await expect
      .poll(() =>
        dialog
          .getByRole("button", { name: /Questa è una frase lunga/u })
          .evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const container = element
              .closest('[data-slot="karaoke-scroll"]')
              ?.getBoundingClientRect();
            if (!container) return false;
            return (
              Math.abs(
                (rect.top + rect.bottom) / 2 -
                  (container.top + container.bottom) / 2,
              ) < 5
            );
          }),
      )
      .toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `${shots}/karaoke-${width}x${height}.png`,
    });
  }
  await dialog.getByRole("button", { name: "Chiudi il testo" }).click();
  await expect(dialog).not.toBeVisible();
});

test("alignment requests refresh the lyrics for the take and master preview", {
  tag: "@audio-output",
}, async ({ page, song: { db, owner, path, title, versionId, takeId } }) => {
  // Fake only the local worker output; the browser uses the real action, RPC and polling.
  const original = await db
    .from("takes")
    .select("lyric_timing")
    .eq("id", takeId)
    .single();
  if (original.error) throw original.error;
  const cleared = await db
    .from("takes")
    .update({ lyric_timing: null })
    .eq("id", takeId);
  if (cleared.error) throw cleared.error;
  await page.goto("/library");
  const dialog = await openPausedKaraoke(page, title);
  await dialog.getByRole("button", { name: "Sincronizza testo" }).click();
  await expect
    .poll(async () => {
      const { data } = await db
        .from("jobs")
        .select("id")
        .eq("version_id", versionId)
        .eq("stage", "align_lyrics");
      return data?.length;
    })
    .toBe(1);
  const aligned = await db
    .from("takes")
    .update({ lyric_timing: original.data?.lyric_timing })
    .eq("id", takeId);
  if (aligned.error) throw aligned.error;
  const completed = await db
    .from("jobs")
    .update({ status: "done" })
    .eq("version_id", versionId)
    .eq("stage", "align_lyrics");
  if (completed.error) throw completed.error;
  await expect(
    dialog.getByRole("button", { name: "Sincronizzazione in corso..." }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "La luna splende" }).click();
  await expect(
    dialog.getByRole("button", { name: "La luna splende" }),
  ).toBeEnabled();
  // The same song now plays its master preview; the worker result is still faked locally.
  const master = await db.from("renders").insert({
    owner_id: owner,
    version_id: versionId,
    kind: "master",
    render_attempt: 1,
    preview_path: path,
  });
  if (master.error) throw master.error;
  const noTakeAudio = await db
    .from("takes")
    .update({ audio_preview_path: null })
    .eq("id", takeId);
  if (noTakeAudio.error) throw noTakeAudio.error;
  await page.reload();
  await openPausedKaraoke(page, title);
  await dialog.getByRole("button", { name: "Sincronizza testo" }).click();
  await expect
    .poll(async () => {
      const { data } = await db
        .from("jobs")
        .select("payload")
        .eq("version_id", versionId)
        .eq("stage", "align_lyrics");
      return data?.some((job) => job.payload?.source === "master");
    })
    .toBe(true);
  const masterAligned = await db
    .from("versions")
    .update({ lyric_timing: original.data?.lyric_timing })
    .eq("id", versionId);
  if (masterAligned.error) throw masterAligned.error;
  await expect(
    dialog.getByRole("button", { name: "Sincronizzazione in corso..." }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "La luna splende" }).click();
  await expect(
    dialog.getByRole("button", { name: "La luna splende" }),
  ).toHaveAttribute("aria-current", "true");
});
