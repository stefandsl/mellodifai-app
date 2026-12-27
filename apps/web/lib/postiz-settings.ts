import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import {
  configPath,
  PostizError,
  PostizProvider,
  publicBase,
  savedConfig,
} from "@mellodifai/shared/publishing/postiz";
import { secureWindowsOwnerOnly } from "../../../ops/lib/windows-acl";

export async function inspectPostiz(owner: string) {
  try {
    const config = await savedConfig(owner);
    return {
      url: config.url,
      accounts: await new PostizProvider(config, 3000).accounts(),
      error: "",
    };
  } catch (e) {
    return {
      url: "",
      accounts: [],
      error: e instanceof PostizError ? e.code : "postiz_unavailable",
    };
  }
}
export async function connectPostiz(owner: string, url: string, key: string) {
  const base = publicBase(url);
  if (
    !key ||
    base.includes(key) ||
    /[^\x21-\x7e]/u.test(key) ||
    key.length > 4096
  )
    throw new PostizError("postiz_auth");
  const accounts = await new PostizProvider({ url: base, key }).accounts();
  const path = configPath(owner);
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const handle = await open(temporary, "wx", 0o600);
  try {
    try {
      if (process.platform === "win32")
        await secureWindowsOwnerOnly(temporary, false);
      await handle.writeFile(`POSTIZ_URL=${base}\nPOSTIZ_API_KEY=${key}\n`);
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return accounts;
}
