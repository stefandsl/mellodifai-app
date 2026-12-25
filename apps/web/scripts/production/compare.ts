import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mediaTool } from "@mellodifai/shared/media-tools";

const execute = promisify(execFile);

// Deterministic interior timestamps, rounded to the source timeline's 30 fps.
export function checkTimes(duration: number) {
  return [0.01, 0.07, 0.18, 0.25, 0.39, 0.51, 0.64, 0.78, 0.9, 0.97].map(
    (f) => Math.round(f * duration * 30) / 30,
  );
}

export async function compareFrame(
  reference: string,
  candidate: string,
  time: number,
  isStill: boolean,
) {
  const at = ["-ss", time.toFixed(6)];
  const result = await execute(
    mediaTool("ffmpeg"),
    [
      "-nostdin",
      "-hide_banner",
      "-nostats",
      "-threads",
      "2",
      ...at,
      "-i",
      reference,
      "-threads",
      "2",
      ...(isStill ? [] : at),
      "-i",
      candidate,
      "-filter_complex_threads",
      "1",
      "-filter_complex",
      "[0:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=960:540:flags=lanczos,format=yuv420p[a];[1:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=960:540:flags=lanczos,format=yuv420p[b];[a][b]ssim=shortest=1[out]",
      "-map",
      "[out]",
      "-frames:v",
      "1",
      "-an",
      "-f",
      "null",
      "-",
    ],
    { timeout: 40_000, windowsHide: true },
  );
  const match = result.stderr.match(/All:([\d.]+)/u);
  const score = Number(match?.[1]);
  if (!Number.isFinite(score)) throw new Error("Missing frame comparison");
  return { time: Number(time.toFixed(3)), ssim: score };
}
