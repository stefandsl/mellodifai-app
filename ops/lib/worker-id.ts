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
