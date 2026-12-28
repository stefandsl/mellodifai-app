import { hostname } from "node:os";

export function resolveWorkerId(
  configured: string | undefined,
  prefix: "worker" | "desktop" = "worker",
): string {
  return (
    configured?.trim() ||
    `${prefix}-${process.env.COMPUTERNAME?.trim() || hostname()}`
  );
}

export function confirmedDead(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}
