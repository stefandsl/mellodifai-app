import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { localSupabaseUrl } from "./local-env";
import {
  screenshotDir,
  serviceClient,
  startFakeWorker,
  stopWorker,
} from "./support";

const email = `e2e-audio-range-${randomUUID()}@mellodifai.test`;
let userId: string | undefined;

test.beforeAll(async () => {
  const db = serviceClient();
  const { error: allowError } = await db
    .from("admin_allowlist")
    .upsert({ email }, { onConflict: "email" });
  if (allowError) throw allowError;
  const { data, error } = await db.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("Visual test user missing");
  userId = data.user.id;
  const { error: profileError } = await db
    .from("profiles")
    .upsert({ id: userId, email, role: "admin" });
  if (profileError) throw profileError;
});

test.beforeEach(async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("E2E base URL required");
  const db = serviceClient();
  // The shared Mailpit can hit its global OTP rate limit; the local admin link keeps
  // this visual check independent of other agents' sign-in traffic.
  const { data, error } = await db.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (error) throw error;
  const url = localSupabaseUrl();
  const anon = process.env.SUPABASE_ANON_KEY ?? "";
  const auth = createClient(url, anon, { auth: { persistSession: false } });
  const verified = await auth.auth.verifyOtp({
    type: "magiclink",
    token_hash: data.properties.hashed_token,
  });
  if (verified.error || !verified.data.session)
    throw new Error("Local visual test sign-in failed");
  const cookies: { name: string; value: string }[] = [];
  const server = createServerClient(url, anon, {
    cookies: {
      getAll: () => cookies,
      setAll: (items) => {
        cookies.push(...items);
      },
    },
  });
  const saved = await server.auth.setSession(verified.data.session);
  if (saved.error) throw new Error("Local visual test session save failed");
  await page
    .context()
    .addCookies(
      cookies.map(({ name, value }) => ({ name, value, url: baseURL })),
    );
});

let worker: Awaited<ReturnType<typeof startFakeWorker>> | undefined;
const project = randomUUID();
const version = randomUUID();
const take = randomUUID();
let path = "";
let mediaDir = "";
let picturePath = "";
let mp3 = "";
let frames = 0;
function pcm(file: string) {
  return execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      file,
      "-af",
      "aresample=48000,aformat=sample_fmts=s32:channel_layouts=stereo",
      "-f",
      "s24le",
      "pipe:1",
    ],
    { maxBuffer: 16000000 },
  );
}
test.beforeAll(async () => {
  if (!userId) throw new Error("Missing range editor test user");
  const db = serviceClient();

  mediaDir = mkdtempSync(join(tmpdir(), "range-mp3-"));
  mp3 = join(mediaDir, "take.mp3");
  path = `previews/${userId}/${project}/it/range.mp3`;
  const lines = [
    { text: "Le luci sul porto", start: 4, end: 8 },
    { text: "Riflesse nel mare", start: 9, end: 14 },
  ];
  const lyrics = lines.map((l) => l.text).join("\n");
  await db
    .from("projects")
    .insert({
      id: project,
      owner_id: userId,
      topic: "Luci sul porto",
      song_settings: { bpm: 120 },
    })
    .throwOnError();
  await db
    .from("versions")
    .insert({
      id: version,
      project_id: project,
      owner_id: userId,
      lang: "it",
      status: "audio_ready",
      display_title: "Luci sul porto",
      lyric_pack: { title: "Luci sul porto", lyrics, style: "Pop" },
    })
    .throwOnError();
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=sin(2*PI*220*t)*(0.1+0.6*abs(sin(t*3.5))*abs(cos(t*0.7))):s=44100:d=32.0007",
    "-c:a",
    "libmp3lame",
    "-b:a",
    "128k",
    mp3,
  ]);
  const audio = readFileSync(mp3);
  frames = pcm(mp3).length / 6;
  const up = await db.storage
    .from("previews")
    .upload(path, audio, { contentType: "audio/mpeg" });
  if (up.error) throw up.error;
  await db
    .from("takes")
    .insert({
      id: take,
      version_id: version,
      owner_id: userId,
      generation: 1,
      take_number: 1,
      audio_preview_path: path,
      lyrics,
      lyric_timing: { source: "timing", lines },
    })
    .throwOnError();
  await db
    .from("versions")
    .update({ chosen_take_id: take })
    .eq("id", version)
    .throwOnError();
  const video = randomUUID();
  await db
    .from("mv_projects")
    .insert({
      id: video,
      version_id: version,
      owner_id: userId,
      title: "Luci sul porto",
      language: "it",
      genre: "pop",
      fps: 24,
      frames: 768,
      cut_plan: {},
    })
    .throwOnError();
  for (const [idx, name] of ["Strofa", "Ritornello"].entries()) {
    const scene = randomUUID();
    await db
      .from("mv_scenes")
      .insert({
        id: scene,
        project_id: video,
        owner_id: userId,
        position: idx,
        section: name,
        section_kind: idx ? "chorus" : "verse",
        start_frame: idx * 384,
        end_frame: (idx + 1) * 384,
      })
      .throwOnError();
    await db
      .from("mv_shots")
      .insert(
        [0, 1].map((n) => ({
          project_id: video,
          scene_id: scene,
          owner_id: userId,
          position: 2 * idx + n,
          segment: 2 * idx + n,
          start_frame: idx * 384 + n * 192,
          end_frame: idx * 384 + (n + 1) * 192,
          kind: "lipsync-single",
          size: "medium",
          angle: "eye-level",
          movement: "static",
          lens: "50mm",
          energy: 0.5,
        })),
      )
      .throwOnError();
  }
  const root = process.env.RUNNER_TEMP ?? process.env.MELLODIFAI_ROOT;
  if (!root) throw new Error("Missing test worker root");
  const renderDir = join(root, "projects", project, "it", "render", "1");
  mkdirSync(renderDir, { recursive: true });
  const picture = join(renderDir, "motion-source.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=160x90:r=8:d=32",
    "-i",
    mp3,
    "-c:v",
    "libx264",
    "-c:a",
    "aac",
    "-shortest",
    picture,
  ]);
  picturePath = `previews/${userId}/${project}/it/motion-source.mp4`;
  const upload = await db.storage
    .from("previews")
    .upload(picturePath, readFileSync(picture), { contentType: "video/mp4" });
  if (upload.error) throw upload.error;
  await db
    .from("renders")
    .insert({
      version_id: version,
      owner_id: userId,
      kind: "master",
      render_attempt: 1,
      path: picture,
      preview_path: picturePath,
    })
    .throwOnError();
  worker = await startFakeWorker(userId, `range-${project}`);
  await expect
    .poll(
      async () =>
        (
          await db
            .from("takes")
            .select("duration_samples")
            .eq("id", take)
            .single()
            .throwOnError()
        ).data.duration_samples,
      { timeout: 30000 },
    )
    .toBe(frames);
});
test.afterAll(async () => {
  if (worker) await stopWorker(worker);
  if (mediaDir) rmSync(mediaDir, { recursive: true, force: true });
  const db = serviceClient();
  if (path)
    await db.storage
      .from("previews")
      .remove([path, picturePath].filter(Boolean));
  if (userId) await db.auth.admin.deleteUser(userId);
  await db.from("admin_allowlist").delete().eq("email", email);
});
test("range primary button keeps the studio primary button styles", async ({
  page,
}) => {
  function buttonStyles(button: Element) {
    const css = getComputedStyle(button);
    return {
      paddingInline: css.paddingInline,
      borderWidth: css.borderWidth,
      borderStyle: css.borderStyle,
      backgroundColor: css.backgroundColor,
      backgroundImage: css.backgroundImage,
    };
  }

  await page.goto("/library");
  await page.getByRole("button", { name: "Importa da Suno" }).click();
  const importSong = page.getByRole("dialog").getByRole("button", {
    name: "Importa la canzone",
  });
  await expect(importSong).toBeVisible();
  await expect(page.locator(".range-editor")).toHaveCount(0);
  const studio = await importSong.evaluate(buttonStyles);
  expect(studio.paddingInline).toBe("16px");
  expect(studio.backgroundImage).toContain("gradient");

  await page.goto(`/editor/${version}?tab=rewrite`);
  const editor = page.locator(".range-editor");
  await expect(editor).toHaveCSS("--_chat-avatar-offset", "0px");
  const submit = editor.getByRole("button", { name: "Ricrea la parte" });
  expect(await submit.evaluate(buttonStyles)).toEqual(studio);
});

for (const width of [390, 1024, 1440]) {
  test(`range editor at ${width}`, async ({ page, browserName }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto(`/editor/${version}?tab=rewrite`);
    const line = page.getByRole("button", {
      name: /Segna o togli la riga: Le luci sul porto/,
    });
    await expect(line).toBeVisible({ timeout: 20000 });
    if ((await line.getAttribute("aria-pressed")) === "true") {
      await line.click();
      await expect(line).toHaveAttribute("aria-pressed", "false");
    }
    await line.click();
    await expect(line).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() =>
        page
          .locator(".range-editor")
          .evaluate((el) =>
            getComputedStyle(el)
              .getPropertyValue("--_chat-avatar-offset")
              .trim(),
          ),
      )
      .toBe("0px");
    expect
      .soft(
        await page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--_chat-avatar-offset")
            .trim(),
        ),
      )
      .toBe("");
    await expect(
      page.getByRole("img", { name: /Forma d'onda/ }),
    ).toHaveAttribute("data-duration-samples", String(frames), {
      timeout: 5000,
    });
    if (browserName === "chromium" && width !== 1024) {
      mkdirSync(screenshotDir(), { recursive: true });
      await page
        .getByText(/Trascina sulla forma d'onda/)
        .evaluate((hint) =>
          hint.scrollIntoView({ block: "start", behavior: "instant" }),
        );
      await page.screenshot({
        path: join(screenshotDir(), `range-${width}.png`),
      });
    }
    await page.getByRole("button", { name: "Ricrea la parte" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("5 crediti");
    if (width !== 1440) {
      await dialog.getByRole("button", { name: "Annulla" }).click();
      return;
    }
    await dialog.getByRole("button", { name: "Ricrea la parte" }).click();
    await expect
      .poll(
        async () => {
          const db = serviceClient();
          const { data } = await db
            .from("jobs")
            .select("status,error")
            .eq("version_id", version)
            .eq("stage", "replace_section")
            .maybeSingle();
          return data?.error ?? data?.status;
        },
        { timeout: 90000 },
      )
      .toBe("done");
    const db = serviceClient();
    const { data: edit } = await db
      .from("section_edits")
      .select("id,start_sample,end_sample,alternatives")
      .eq("version_id", version)
      .single()
      .throwOnError();
    const root = process.env.RUNNER_TEMP ?? process.env.MELLODIFAI_ROOT;
    if (!root) throw new Error("Missing worker root");
    const original = pcm(mp3);
    expect(edit.alternatives[0].path).toMatch(/\.mp3$/u);
    const alternate = pcm(
      join(
        root,
        "projects",
        project,
        "it",
        "out",
        "it",
        "sections",
        `${edit.id}-1.flac`,
      ),
    );
    const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
    const start = edit.start_sample * 6,
      end = edit.end_sample * 6;
    expect(alternate.length).toBe(original.length);
    expect(hash(alternate.subarray(0, start))).toBe(
      hash(original.subarray(0, start)),
    );
    expect(hash(alternate.subarray(end))).toBe(hash(original.subarray(end)));
    expect(hash(alternate.subarray(start, end))).not.toBe(
      hash(original.subarray(start, end)),
    );
    await page
      .getByRole("button", { name: "Tieni questa" })
      .first()
      .click({ timeout: 90000 });
    await expect(
      page.getByRole("button", { name: "Tieni questa" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Annulla rigenerazione" }).click();
    await expect
      .poll(async () => {
        const { data } = await db
          .from("versions")
          .select("chosen_take_id")
          .eq("id", version)
          .single()
          .throwOnError();
        return data.chosen_take_id;
      })
      .toBe(take);
  });
}

for (const width of [390, 1024, 1440]) {
  test(`local motion graphics at ${width}`, async ({ page }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/editor/${version}?tab=rewrite`);
    const radio = page.getByRole("radio", { name: "Grafica animata" });
    await radio.focus();
    await radio.press("Space");
    await expect(radio).toHaveAttribute("aria-checked", "true");
    const prompt = page.getByRole("textbox", {
      name: /Istruzioni per la grafica/,
    });
    await prompt.fill("Fai salire il testo");
    await expect(
      page.getByText("Locale · 0 crediti", { exact: true }),
    ).toBeVisible();
    const submit = page.getByRole("button", { name: "Rigenera la grafica" });
    await expect(submit).toBeEnabled();
    expect(
      await page
        .locator(".range-editor")
        .evaluate(
          (el) => el.scrollWidth <= document.documentElement.clientWidth,
        ),
    ).toBe(true);
    if (width !== 1440) return;
    await submit.press("Enter");
    await expect(
      page.getByRole("status").filter({ hasText: "Grafica pronta" }),
    ).toBeVisible();
    await expect(page.locator("video[aria-label=Alternativa]")).toBeVisible();
    await page
      .getByRole("button", { name: "Tieni questa grafica" })
      .press("Enter");
    await page
      .getByRole("button", { name: "Annulla rigenerazione" })
      .press("Enter");
    await expect
      .poll(
        async () =>
          (
            await serviceClient()
              .from("versions")
              .select("chosen_take_id")
              .eq("id", version)
              .single()
          ).data?.chosen_take_id,
      )
      .toBe(take);
  });
}
