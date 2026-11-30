// @vitest-environment node
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { createEdgeProxy } from "../../../../ops/edge-proxy";
import { isPublicSitePath } from "../../../../ops/lib/site-routes";
import { publicDirectory } from "./public-directory";

it("covers every public route handler in the site route group", () => {
  const handlers = readdirSync(new URL("../../app/(site)/", import.meta.url), {
    recursive: true,
    encoding: "utf8",
  })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => /(?:^|\/)(?:route\.ts|page\.tsx)$/.test(path));
  expect(handlers).toContain("route.ts");
  for (const handler of handlers) {
    const path =
      "/" +
      handler
        .replace(/\/?(?:route\.ts|page\.tsx)$/, "")
        .replaceAll("[slug]", "example");
    expect(isPublicSitePath(path), handler).toBe(true);
  }
});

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
