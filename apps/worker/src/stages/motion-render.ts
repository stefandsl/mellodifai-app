import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import type { Scene } from "./motion-scenes.js";

export { generateScenes } from "./motion-scenes.js";

const run = promisify(execFile);
export async function pictureRange(
  source: string,
  startSample: number,
  endSample: number,
) {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height,r_frame_rate,avg_frame_rate,pix_fmt,duration:format=duration",
    "-of",
    "json",
    source,
  ]);
  const probe = JSON.parse(stdout);
  const stream = probe.streams[0];
  const rate = stream.r_frame_rate as string;
  const [num = 0, den = 0] = rate.split("/").map(Number);
  const fps = num / den;
  const frame = (sample: number) => Math.ceil((sample * num) / (48000 * den));
  const first = frame(startSample),
    end = frame(endSample);
  if (
    !Number.isFinite(fps) ||
    fps <= 0 ||
    fps > 120 ||
    end <= first ||
    startSample < 0 ||
    end > Math.round(Number(stream.duration ?? probe.format.duration) * fps) ||
    stream.pix_fmt !== "yuv420p"
  )
    throw new Error(
      "Motion graphics require a nonempty range in a YUV420 picture master.",
    );
  return {
    first,
    end,
    fps,
    rate,
    width: Number(stream.width),
    height: Number(stream.height),
  };
}

export async function renderMotion({
  source,
  clean,
  output,
  dir,
  startSample,
  endSample,
  scenes,
  signal,
}: {
  source: string;
  clean: string;
  output: string;
  dir: string;
  startSample: number;
  endSample: number;
  scenes: Scene[];
  signal?: AbortSignal;
}) {
  const { first, end, rate, width, height } = await pictureRange(
    source,
    startSample,
    endSample,
  );
  const frames = await mkdtemp(join(dir, "overlay-"));
  try {
    const browser = await chromium.launch({
      args: ["--disable-gpu", "--font-render-hinting=none"],
    });
    try {
      const page = await browser.newPage({
        viewport: { width, height },
        deviceScaleFactor: 1,
      });
      await page.route("http**/*", (route) => route.abort());
      const font = await readFile(
        createRequire(import.meta.url).resolve(
          "@fontsource/oswald/files/oswald-latin-700-normal.woff2",
        ),
        "base64",
      );
      await page.setContent(
        `<style>@font-face{font-family:studio;src:url(data:font/woff2;base64,${font})}body{margin:0}b{position:absolute;left:8%;max-width:84%;font:8vh studio,sans-serif;color:white;background:#151525dd;border-left:.7em solid;padding:.15em .55em;white-space:pre-wrap;overflow-wrap:anywhere}</style><b></b>`,
      );
      await page.evaluate(() => document.fonts.load("16px studio"));
      for (let i = 0; i < end - first; i++) {
        signal?.throwIfAborted();
        const s = scenes.find((s) => s.start <= i && i < s.end);
        await page.locator("b").evaluate(
          (el, { s, i }) => {
            el.toggleAttribute("hidden", !s);
            if (!s) return;
            el.textContent = s.text;
            el.style.borderColor = s.accent;
            el.style.top = { top: "10%", center: "42%", bottom: "75%" }[
              s.position
            ];
            const t = (i - s.start) / Math.max(1, s.end - s.start - 1);
            el.style.transform =
              s.motion === "rise"
                ? `translateY(${(1 - t) * 35}%)`
                : s.motion === "pulse"
                  ? `scale(${1 + 0.1 * Math.sin(t * Math.PI)})`
                  : "none";
          },
          { s, i },
        );
        await page.screenshot({
          path: join(frames, `${String(i).padStart(6, "0")}.png`),
          omitBackground: true,
        });
      }
    } finally {
      await browser.close();
    }
    const prefix =
      first > 0
        ? `[0:v]trim=end_frame=${first},setpts=PTS-STARTPTS[before];`
        : "";
    const graph =
      prefix +
      `[1:v]trim=start_frame=${first}:end_frame=${end},setpts=PTS-STARTPTS[base];[base][2:v]overlay=shortest=1[layer];[0:v]trim=start_frame=${end},setpts=PTS-STARTPTS[after];${first > 0 ? "[before]" : ""}[layer][after]concat=n=${first > 0 ? 3 : 2}:v=1:a=0[out]`;
    await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-i",
        source,
        "-i",
        clean,
        "-framerate",
        rate,
        "-i",
        join(frames, "%06d.png"),
        "-filter_complex",
        graph,
        "-map",
        "[out]",
        "-map",
        "0:a?",
        "-c:a",
        "copy",
        "-c:v",
        "ffv1",
        output,
      ],
      { signal },
    );
  } finally {
    await rm(frames, { recursive: true, force: true });
  }
}
