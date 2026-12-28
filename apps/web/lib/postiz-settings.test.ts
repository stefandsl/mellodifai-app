// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { savedConfig } from "@mellodifai/shared/publishing/postiz";
import { expect, it, vi } from "vitest";
import { fakePostiz } from "../../../packages/shared/test/fake-postiz";
import { connectPostiz, inspectPostiz } from "./postiz-settings";

vi.mock("server-only", () => ({}));
it("saves a verified key privately for the signed-in owner and keeps a working connection after bad input", async () => {
  const root = await mkdtemp(join(tmpdir(), "postiz-settings-"));
  const owner = randomUUID(),
    api = await fakePostiz();
  vi.stubEnv("MDF_DESKTOP", "1");
  vi.stubEnv("MELLODIFAI_ROOT", root);
  try {
    expect(await connectPostiz(owner, api.url, api.key)).toHaveLength(3);
    await expect(
      connectPostiz(owner, api.url, randomUUID()),
    ).rejects.toMatchObject({ code: "postiz_auth" });
    expect((await savedConfig(owner)).key === api.key).toBe(true);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const summary = await inspectPostiz(owner);
    expect(timeout).toHaveBeenCalledWith(3000);
    timeout.mockRestore();
    expect(summary.accounts).toHaveLength(3);
    expect(JSON.stringify(summary).includes(api.key)).toBe(false);
    await expect(savedConfig(randomUUID())).rejects.toMatchObject({
      code: "postiz_missing",
    });
  } finally {
    vi.unstubAllEnvs();
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});
