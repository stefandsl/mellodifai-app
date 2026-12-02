// @vitest-environment node
import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEdgeProxy } from "../../../../../ops/edge-proxy";
import { PRODUCTION_WEB_TRUSTED_PROXY } from "../../../../../ops/lib/services";

const mock = vi.hoisted(() => ({
  headers: new Headers(),
  send: vi.fn(),
  verify: vi.fn(),
  session: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => mock.headers }));
vi.mock("@/lib/locale", () => ({ getLocale: async () => "en" }));
vi.mock("@/lib/ops/context", () => ({ sessionCtx: mock.session }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { signInWithOtp: mock.send, verifyOtp: mock.verify },
  }),
}));

import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { POST } from "./route";

const servers: Server[] = [];

async function listen(server: Server): Promise<string> {
  servers.push(server);
  if (!server.listening) await once(server, "listening");
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

function sendHttp(
  origin: string,
  path: string,
  headers: Record<string, string>,
  body: string,
) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(origin, { path, method: "POST", headers }, (res) => {
      let text = "";
      res.on("data", (chunk) => {
        text += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function callRoute(
  headers: Record<string, string>,
  fields: Record<string, string>,
) {
  const req = new NextRequest("https://app.mellodifai.com/login", {
    method: "POST",
    headers: {
      host: "app.mellodifai.com",
      origin: "https://app.mellodifai.com",
      accept: "application/json",
      ...headers,
    },
    body: new URLSearchParams(fields),
  });
  mock.headers = req.headers;
  return POST(req);
}

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitsForTests();
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  mock.send.mockResolvedValue({ error: null });
  mock.verify.mockResolvedValue({ error: null });
  mock.session.mockRejectedValue(new Error("No session"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeAllConnections();
        }),
    ),
  );
});

describe("POST /login route handler rate-limit bucketing", () => {
  it("gives separate buckets to different client IPs through the production edge proxy and prevents forged client headers from picking a bucket", async () => {
    vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", PRODUCTION_WEB_TRUSTED_PROXY);
    let now = Date.parse("2026-12-02T10:00:00Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);

    const nextServer = await listen(
      createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          if (typeof value === "string") headers.set(name, value);
          else if (Array.isArray(value)) headers.set(name, value.join(", "));
        }
        const nextReq = new NextRequest(
          `https://app.mellodifai.com${req.url ?? "/login"}`,
          {
            method: req.method ?? "POST",
            headers,
            body: Buffer.concat(chunks),
          },
        );
        mock.headers = nextReq.headers;
        const routeRes = await POST(nextReq);
        res.writeHead(routeRes.status, {
          "content-type":
            routeRes.headers.get("content-type") ?? "application/json",
        });
        res.end(await routeRes.text());
      }).listen(0, "127.0.0.1"),
    );
    const authServer = await listen(
      createServer((_req, res) => res.writeHead(404).end()).listen(
        0,
        "127.0.0.1",
      ),
    );
    const edge = await listen(
      createEdgeProxy({
        listen: 0,
        next: nextServer,
        auth: authServer,
        mode: "prod",
      }),
    );

    const postViaEdge = (
      realIp: string,
      email: string,
      forgedHeaders: Record<string, string> = {},
    ) =>
      sendHttp(
        edge,
        "/login",
        {
          origin: "https://app.mellodifai.com",
          accept: "application/json",
          "content-type": "application/x-www-form-urlencoded",
          "cf-connecting-ip": realIp,
          ...forgedHeaders,
        },
        new URLSearchParams({ intent: "send", email, code: "" }).toString(),
      );

    // Client A sends 15 requests across three 15-minute edge windows (all within Next's 1-hour
    // window), forging different x-forwarded-for and x-real-ip headers on every request.
    for (let i = 0; i < 15; i++) {
      if (i > 0 && i % 5 === 0) now += 15 * 60_000 + 1_000;
      const res = await postViaEdge(
        "198.51.100.10",
        `victim-${i}@example.test`,
        {
          "x-forwarded-for": `203.0.113.${i + 1}`,
          "x-real-ip": `203.0.114.${i + 1}`,
        },
      );
      expect(res.status).toBe(200);
    }
    expect(mock.send).toHaveBeenCalledTimes(15);

    // Next 15-minute edge window opens (still inside Next's 1-hour window): Client A's 16th
    // request reaches the Next route handler and is blocked despite a fresh forged header.
    now += 15 * 60_000 + 1_000;
    const blocked = await postViaEdge(
      "198.51.100.10",
      "victim-15@example.test",
      {
        "x-forwarded-for": "203.0.113.200",
        "x-real-ip": "203.0.114.200",
      },
    );
    expect(blocked.status).toBe(200);
    expect(mock.send).toHaveBeenCalledTimes(15);

    // Client B on a different real IP gets its own bucket and succeeds immediately.
    const otherClient = await postViaEdge("203.0.113.20", "owner@example.test");
    expect(otherClient.status).toBe(200);
    expect(mock.send).toHaveBeenCalledTimes(16);
  });

  it("ignores forged client forwarding prefixes and unrelated headers directly in the route handler", async () => {
    vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", PRODUCTION_WEB_TRUSTED_PROXY);

    // A client prepending a forged IP to x-forwarded-for or rotating cf-connecting-ip / x-real-ip
    // cannot escape its rightmost proxy-appended IP bucket.
    for (let i = 0; i < 16; i++) {
      await callRoute(
        {
          "x-forwarded-for": `203.0.113.${i + 1}, 198.51.100.10`,
          "cf-connecting-ip": `203.0.114.${i + 1}`,
          "x-real-ip": `203.0.115.${i + 1}`,
        },
        { intent: "send", email: `direct-${i}@example.test`, code: "" },
      );
    }
    expect(mock.send).toHaveBeenCalledTimes(15);

    // A second client IP is unaffected.
    await callRoute(
      { "x-forwarded-for": "203.0.113.20" },
      { intent: "send", email: "second-client@example.test", code: "" },
    );
    expect(mock.send).toHaveBeenCalledTimes(16);
  });

  it("ignores all forged forwarding headers in the route handler when MELLODIFAI_TRUSTED_PROXY is unset", async () => {
    vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "");

    for (let i = 0; i < 16; i++) {
      await callRoute(
        {
          "x-forwarded-for": `203.0.113.${i + 1}`,
          "cf-connecting-ip": `203.0.114.${i + 1}`,
          "x-real-ip": `203.0.115.${i + 1}`,
        },
        { intent: "send", email: `forged-${i}@example.test`, code: "" },
      );
    }
    expect(mock.send).toHaveBeenCalledTimes(15);
  });

  it("keeps the owner able to request and verify a code through POST /login when an attacker exhausts limits from another IP", async () => {
    vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", PRODUCTION_WEB_TRUSTED_PROXY);
    const owner = "owner@example.test";

    // Attacker exhausts both send and wrong-code limits for the owner from another IP.
    for (let i = 0; i < 6; i++) {
      await callRoute(
        { "x-forwarded-for": "198.51.100.10" },
        { intent: "send", email: owner, code: "" },
      );
    }
    expect(mock.send).toHaveBeenCalledTimes(5);

    mock.verify.mockResolvedValue({ error: { message: "invalid" } });
    for (let i = 0; i < 6; i++) {
      await callRoute(
        { "x-forwarded-for": "198.51.100.10" },
        { intent: "verify", email: owner, code: "000000" },
      );
    }
    expect(mock.verify).toHaveBeenCalledTimes(5);

    // Owner on their own IP can both send a fresh link and verify their code.
    await callRoute(
      { "x-forwarded-for": "203.0.113.20" },
      { intent: "send", email: owner, code: "" },
    );
    expect(mock.send).toHaveBeenCalledTimes(6);

    mock.verify.mockResolvedValue({ error: null });
    const verifyRes = await callRoute(
      { "x-forwarded-for": "203.0.113.20" },
      { intent: "verify", email: owner, code: "123456" },
    );
    expect(verifyRes.status).toBe(200);
    expect(await verifyRes.json()).toMatchObject({ destination: "/create" });
    expect(mock.verify).toHaveBeenCalledTimes(6);
  });
});
