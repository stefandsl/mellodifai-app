import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test as base } from "@playwright/test";
import { createEdgeProxy } from "../../../../ops/edge-proxy";

export const edgeTest = base.extend({
  baseURL: async ({ baseURL }, use) => {
    if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1")
      throw new Error(
        "The directory check requires the loopback test web server",
      );
    const edge = createEdgeProxy({
      mode: "prod",
      listen: 0,
      next: baseURL,
      auth: baseURL,
    });
    try {
      await once(edge, "listening");
      await use(`http://127.0.0.1:${(edge.address() as AddressInfo).port}`);
    } finally {
      edge.closeAllConnections();
      await new Promise<void>((resolve) => edge.close(() => resolve()));
    }
  },
});
