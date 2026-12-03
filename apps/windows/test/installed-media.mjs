import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseEnv } from "node:util";

const [target, probe] = process.argv.slice(2);
const web = createRequire(join(target, "app/apps/web/package.json"));
const { chromium, expect } = web("@playwright/test");
const { createClient } = web("@supabase/supabase-js");
const env = parseEnv(
  readFileSync(join(target, "data/stacks/desktop/worker.env"), "utf8"),
);
const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
const origin = "http://127.0.0.1:46300";
const { data, error } = await db.auth.admin.generateLink({
  type: "magiclink",
  email: "tester@example.com",
});
assert.ifError(error);
const title = "Installed media smoke";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage({ locale: "it-IT" });
  page.setDefaultTimeout(30_000);
  await page.goto(
    origin +
      "/auth/confirm?type=magiclink&token_hash=" +
      encodeURIComponent(data.properties.hashed_token),
  );
  await page.goto(origin + "/library");
  await page.getByRole("button", { name: "Importa da Suno" }).click();
  const dialog = page.getByRole("dialog", { name: "Importa da Suno" });
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "renamed.mp3",
    mimeType: "audio/mpeg",
    buffer: Buffer.from("plain text"),
  });
  await expect(page.getByText(/renamed\.mp3/).last()).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Titolo" })).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Close", exact: true }),
  ).toHaveCount(0);
  // Two seconds of mono PCM at 8 kHz, independent of host audio tooling.
  const wave = Buffer.alloc(44 + 32000);
  wave.write("RIFF");
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(16000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(32000, 40);
  for (let i = 0; i < 16000; i++)
    wave.writeInt16LE(
      Math.round(4000 * Math.sin((2 * Math.PI * 440 * i) / 8000)),
      44 + i * 2,
    );
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({ name: "short.wav", mimeType: "audio/wav", buffer: wave });
  await dialog.getByRole("textbox", { name: "Titolo" }).fill(title);
  await dialog.getByRole("button", { name: "Importa la canzone" }).click();
  async function version() {
    const { data, error } = await db
      .from("projects")
      .select("versions(id,status)")
      .eq("topic", title)
      .maybeSingle();
    assert.ifError(error);
    return data?.versions[0];
  }
  await expect
    .poll(async () => (await version())?.status, {
      timeout: 90000,
      message: "Imported WAV must reach Solo audio",
    })
    .toBe("audio_ready");
  const { id } = await version();
  await page.reload();
  await page
    .getByRole("article", { name: title })
    .getByRole("button", { name: "Crea video visualizer: " + title })
    .click();
  await page
    .getByTestId("video-studio")
    .getByRole("button", { name: "Renderizza video (MP4)" })
    .click();
  let mp4;
  let failure;
  await expect
    .poll(
      async () => {
        const { data, error } = await db
          .from("renders")
          .select("path,preview_path")
          .eq("kind", "visualizer")
          .eq("version_id", id)
          .maybeSingle();
        assert.ifError(error);
        mp4 = data?.path;
        if (mp4 && data.preview_path) return true;
        const { data: job, error: jobError } = await db
          .from("jobs")
          .select("status,error")
          .eq("version_id", id)
          .eq("stage", "visualizer")
          .maybeSingle();
        assert.ifError(jobError);
        if (job?.status !== "failed") return false;
        failure = job.error || "Visualizer job failed";
        return true;
      },
      { timeout: 180000, message: "Visualizer must deliver the MP4" },
    )
    .toBe(true);
  assert(!failure, failure);
  const info = JSON.parse(
    execFileSync(
      probe,
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", mp4],
      { encoding: "utf8", windowsHide: true },
    ),
  );
  assert(info.format.format_name.split(",").includes("mp4"));
  assert(
    info.streams.some(
      (s) => s.codec_type === "video" && s.codec_name === "h264",
    ),
  );
  assert(info.streams.some((s) => s.codec_type === "audio"));
  const stock = await page.request.get(
    origin + "/media/uploads/stock/visualizer/bg-01.jpg",
  );
  assert.equal(stock.status(), 200);
  assert.equal(stock.headers()["content-type"], "image/jpeg");
  assert.deepEqual(
    await stock.body(),
    readFileSync(join(target, "app/packages/visualizer/stock/bg-01.jpg")),
  );
  const manifest = JSON.parse(
    readFileSync(join(target, "app/ops/lib/native/manifest.json"), "utf8"),
  );
  const downloader = manifest.artifacts["yt-dlp"];
  const executable = join(
    target,
    "data/cache/native/yt-dlp",
    downloader.version,
    "win32-x64",
    downloader.entry["win32-x64"],
  );
  assert.equal(
    execFileSync(executable, ["--ignore-config", "--version"], {
      encoding: "utf8",
      windowsHide: true,
    }).trim(),
    downloader.version,
  );
} catch (error) {
  const { data } = await db
    .from("projects")
    .select("versions(status,jobs(id,stage,status,error))")
    .eq("topic", title);
  console.error("Installed media job diagnostics", JSON.stringify(data));
  for (const project of data ?? []) {
    for (const version of project.versions) {
      for (const job of version.jobs) {
        const { data: events } = await db
          .from("job_events")
          .select("message")
          .eq("job_id", job.id)
          .order("id", { ascending: false })
          .limit(30);
        console.error(
          job.stage,
          events
            ?.reverse()
            .map(({ message }) => message)
            .join("\n"),
        );
      }
    }
  }
  throw error;
} finally {
  await browser.close();
}
