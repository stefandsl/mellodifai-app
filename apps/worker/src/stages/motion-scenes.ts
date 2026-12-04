import { z } from "zod";

const scene = z.strictObject({
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  text: z.string().max(500),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
  position: z.enum(["top", "center", "bottom"]),
  motion: z.enum(["rise", "pulse", "still"]),
});
export type Scene = z.infer<typeof scene>;
export type SceneModel = (
  direction: string,
  lyrics: string,
  frames: number,
) => Promise<unknown>;

const localModel: SceneModel = async (direction, lyrics, frames) => {
  const model = process.env.MOTION_MODEL;
  if (!model || model.includes(":cloud") || model.endsWith("-cloud"))
    throw new Error("Configure an installed local MOTION_MODEL.");
  const info = await fetch("http://127.0.0.1:11434/api/show", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  if (!info.ok)
    throw new Error("Install the configured motion model on the render PC.");
  const metadata = await info.json();
  if (
    metadata.remote_model ||
    metadata.remote_host ||
    !metadata.model_info?.["general.architecture"]
  )
    throw new Error("Motion graphics require local model weights.");
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(120000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      format: z.toJSONSchema(z.array(scene)),
      options: { temperature: 0, seed: 42 },
      messages: [
        {
          role: "system",
          content:
            "Design a sequence of non-overlapping lyric graphics. Return a JSON array with half-open frame bounds relative to this selection, in chronological order. Use the supplied lyric text.",
        },
        {
          role: "user",
          content: JSON.stringify({ direction, lyrics, frames }),
        },
      ],
    }),
  });
  if (!response.ok) throw new Error("Local scene model unavailable.");
  const result = await response.json();
  return JSON.parse(result.message.content);
};
export async function generateScenes(
  direction: string,
  lyrics: string,
  frames: number,
  model: SceneModel = localModel,
) {
  const scenes = z
    .array(scene)
    .min(1)
    .max(128)
    .parse(await model(direction, lyrics, frames));
  let end = 0;
  for (const item of scenes) {
    if (item.start < end || item.end <= item.start || item.end > frames)
      throw new Error("Invalid motion scene bounds");
    end = item.end;
  }
  return scenes;
}
