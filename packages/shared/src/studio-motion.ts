import { z } from "zod";

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const motionFile = z.object({
  path: z.string().min(1),
  hash: digest,
  size: z.number().int().positive(),
  modified: z.number().nonnegative(),
});
export const motionRecipe = z.object({
  id: digest,
  language: z.string().regex(/^[A-Z]{2}[0-9]?$/u),
  duration: z.number().positive().max(1200),
  gain: z.number().min(-24).max(24),
  assets: z.record(z.string().max(180), motionFile),
  audio: motionFile,
});
export type MotionFile = z.infer<typeof motionFile>;
export type MotionRecipe = z.infer<typeof motionRecipe>;
export const modeSchema = z.enum(["preview", "master"]);
export type MotionMode = z.infer<typeof modeSchema>;
export const renderIntent = z
  .object({
    recipe: digest,
    mode: modeSchema,
    from: z.number().min(0).max(1200),
  })
  .strict();
export const motionRequest = renderIntent.extend({
  id: z.string().uuid(),
  owner: z.string().uuid(),
  created: z.number().int().positive(),
});
export type MotionRequest = z.infer<typeof motionRequest>;
export function motionRange(
  request: z.infer<typeof renderIntent>,
  duration: number,
) {
  const total = Math.round(duration * 30);
  if (request.mode === "master")
    return { first: 0, frames: total, width: 3840, height: 2160 };
  const frames = Math.min(total, 12 * 30);
  return {
    first: Math.min(Math.round(request.from * 30), total - frames),
    frames,
    width: 960,
    height: 540,
  };
}
export const motionStatus = z.object({
  request: motionRequest,
  state: z.enum([
    "waiting",
    "rendering",
    "ready",
    "cancelled",
    "failed",
    "space",
    "changed",
  ]),
  percent: z.number().int().min(0).max(100),
  updated: z.number().int().positive(),
  size: z.number().int().positive().optional(),
  modified: z.number().nonnegative().optional(),
});
export type MotionStatus = z.infer<typeof motionStatus>;
export type Progress = Pick<MotionStatus, "state" | "percent" | "updated"> & {
  id: string;
  mode: MotionMode;
  from: number;
  seconds: number;
};

export type RenderSpace = {
  separate: boolean;
  dataReady: boolean;
  estimatedBytes: number;
  availableBytes: number;
  enough: boolean;
};

// Keep the native desktop's startup reserve on its data volume. A separate
// output volume needs its own free space, plus headroom between checks.
export function renderBudget(
  mode: MotionMode,
  seconds: number,
  dataFree: number,
  separateFree?: number,
): RenderSpace {
  const buffer = 64 * 1024 ** 2;
  const dataReserve = 5 * 1024 ** 3;
  const separate = separateFree !== undefined;
  const dataReady = dataFree >= dataReserve + buffer;
  const estimatedBytes = Math.ceil(
    seconds * (mode === "master" ? 8_000_000 : 1_000_000),
  );
  const usable =
    (separateFree ?? dataFree) - (separate ? 1024 ** 3 : dataReserve) - buffer;
  return {
    separate,
    dataReady,
    estimatedBytes,
    availableBytes: Math.max(0, usable),
    enough: dataReady && usable >= estimatedBytes,
  };
}
