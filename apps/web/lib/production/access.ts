import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isRemote } from "../remote";

const loopback = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/iu;
export function desktopRoot(
  headers: Headers,
  env: Record<string, string | undefined>,
) {
  const home = env.MELLODIFAI_ROOT;
  const host = headers.get("host") ?? "";
  const forwarded = headers.get("x-forwarded-host");
  const ip = headers.get("x-forwarded-for");
  if (
    env.MDF_DESKTOP !== "1" ||
    !home ||
    !isAbsolute(home) ||
    isRemote(headers) ||
    !loopback.test(host) ||
    (forwarded && forwarded !== host) ||
    (ip && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip)) ||
    headers.has("forwarded") ||
    ["cross-site", "same-site"].includes(headers.get("sec-fetch-site") ?? "")
  )
    return null;
  return home;
}

export async function ownerStudio(
  headers: Headers,
  email: string | undefined,
  role: string | undefined,
  env = process.env,
) {
  const home = desktopRoot(headers, env);
  if (!home || !email || role !== "admin") return null;
  try {
    const owner = JSON.parse(
      await readFile(join(home, "config", "owner.json"), "utf8"),
    );
    return owner.email?.toLowerCase() === email.toLowerCase()
      ? join(home, "studio")
      : null;
  } catch {
    return null;
  }
}
