// @vitest-environment node
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { createEdgeProxy } from "../../../../ops/edge-proxy";
import { publicDirectory } from "./public-directory";

it("serves every directory entry through the production edge", async () => {
  vi.stubEnv("MDF_PUBLIC_SITE", "1");
  vi.stubEnv("SITE_URL", "https://site.example");
  const web = createServer((_req, res) => res.end("page")).listen(
    0,
    "127.0.0.1",
  );
  await once(web, "listening");
  const origin = (server: typeof web) =>
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const edge = createEdgeProxy({
    mode: "prod",
    listen: 0,
    next: origin(web),
    auth: origin(web),
  });
  try {
    await once(edge, "listening");
    for (const { url } of publicDirectory()) {
      const path = new URL(url).pathname;
      expect((await fetch(origin(edge) + path)).status, path).toBe(200);
    }
  } finally {
    edge.close();
    web.close();
    vi.unstubAllEnvs();
  }
});
