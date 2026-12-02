// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  headers: new Headers(),
  send: vi.fn(),
  verify: vi.fn(),
  session: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => mock.headers }));
vi.mock("@/lib/locale", () => ({ getLocale: async () => "it" }));
vi.mock("@/lib/ops/context", () => ({ sessionCtx: mock.session }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { signInWithOtp: mock.send, verifyOtp: mock.verify },
  }),
}));

import {
  clientAddress,
  nonOwnerInstallSendCap,
  sendSignInLink,
  sendSignupLink,
  verifyEmailCode,
} from "@/lib/auth-email";
import {
  RATE_LIMIT_MAX_KEYS,
  recordEmailSendCooldown,
  recordRateLimit,
  reserveEmailCodeAttempt,
  resetRateLimitsForTests,
} from "@/lib/rate-limit";
import { AUTH_ORIGINS } from "../../../ops/lib/auth-origins";

let sequence = 0;
let email: string;
beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitsForTests();
  vi.stubEnv("SITE_URL", "http://127.0.0.1:3001");
  mock.headers = new Headers({
    origin: "http://localhost:3001",
    host: "localhost:3001",
  });
  mock.send.mockResolvedValue({ error: null });
  mock.verify.mockResolvedValue({ error: null });
  mock.session.mockRejectedValue(new Error("No session"));
  email = `person-${sequence++}@example.test`;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("sends on the server without a session, signup or an arbitrary redirect", async () => {
  expect(await sendSignInLink(email, "/library")).toEqual({ ok: true });
  expect(mock.send).toHaveBeenCalledWith({
    email,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: "http://localhost:3001/auth/confirm?next=%2Flibrary",
    },
  });
  expect(mock.session).not.toHaveBeenCalled();
});

it("returns the same answer for allowlisted, refused and upstream-limited emails", async () => {
  vi.stubEnv("SITE_URL", "http://127.0.0.1:3210");
  mock.headers = new Headers({
    origin: "http://127.0.0.1:3210",
    host: "127.0.0.1:3210",
  });
  for (const error of [
    null,
    { code: "signup_disabled" },
    { status: 429, code: "over_email_send_rate_limit" },
    { status: 503 },
  ]) {
    mock.send.mockResolvedValue({ error });
    expect(await sendSignInLink(email, "/create")).toEqual({ ok: true });
  }
  mock.send.mockRejectedValue(
    Object.assign(new Error("Email rate limit exceeded"), { status: 429 }),
  );
  expect(await sendSignInLink(email, "/create")).toEqual({ ok: true });
});

it("gives the same rate-limited answer to known and unknown emails during per-email cooldown without locking out for an hour (T53 item 2)", async () => {
  vi.useFakeTimers();
  // dev/desktop free burst is 2 (matching GoTrue auth.rate_limit.email_sent).
  for (let i = 0; i < 2; i++) {
    expect(await sendSignInLink("known@example.test", "/create")).toEqual({
      ok: true,
    });
  }
  expect(mock.send).toHaveBeenCalledTimes(2);

  // Even if GoTrue would return 429 for a known account and 422 otp_disabled for an unknown one,
  // the app-side per-email cooldown runs before Supabase and returns the exact same message to both.
  mock.send.mockResolvedValueOnce({
    error: { status: 429, code: "over_email_send_rate_limit" },
  });
  const known = await sendSignInLink(" KNOWN@EXAMPLE.TEST ", "/create");
  expect(mock.send).toHaveBeenCalledTimes(2);

  // After the initial 30-second cooldown (never a 1-hour lockout), cooldown allows another send.
  vi.advanceTimersByTime(29_000);
  expect(await sendSignInLink("known@example.test", "/create")).toMatchObject({
    ok: false,
    code: "rate_limited",
  });
  vi.advanceTimersByTime(1_000);
  expect(await sendSignInLink("known@example.test", "/create")).toEqual({
    ok: true,
  });

  // In a fresh hour, an unknown email gets the exact same cooldown answer.
  resetRateLimitsForTests();
  for (let i = 0; i < 2; i++) {
    expect(await sendSignInLink("unknown@example.test", "/create")).toEqual({
      ok: true,
    });
  }
  mock.send.mockResolvedValueOnce({
    error: { status: 422, code: "otp_disabled" },
  });
  const unknown = await sendSignInLink("UNKNOWN@EXAMPLE.TEST", "/create");

  expect(known).toEqual(unknown);
  expect(known).toMatchObject({ ok: false, code: "rate_limited" });
  if (!known.ok) {
    expect(known.error).toContain("troppi codici");
    expect(known.error).not.toContain("un'ora");
  }
  expect(mock.send).toHaveBeenCalledTimes(4);
});

it("applies a growing wait between codes per client IP + email and never locks out for an hour (T53 item 2)", async () => {
  vi.useFakeTimers();
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "cloudflare");
  const owner = "owner@example.test";
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "cf-connecting-ip": "198.51.100.1",
  });

  // Spend the initial 5-send burst from one client IP.
  for (let i = 0; i < 5; i++) {
    expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });
  }
  // Wait out the 15-minute burst window, then send code #6 (passes 30s cooldown too).
  vi.advanceTimersByTime(15 * 60_000);
  expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });

  // Subsequent waits grow: 60s -> 120s -> 240s -> 300s (capped at 5 minutes, never 1 hour).
  for (const expectedWaitSec of [60, 120, 240, 300, 300]) {
    expect(await sendSignInLink(owner, "/create")).toMatchObject({
      ok: false,
      code: "rate_limited",
    });
    // Rejected attempts during cooldown must not reset or extend the wait.
    vi.advanceTimersByTime((expectedWaitSec - 1) * 1000);
    expect(await sendSignInLink(owner, "/create")).toMatchObject({
      ok: false,
      code: "rate_limited",
    });
    vi.advanceTimersByTime(1000);
    expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });
  }
  expect(mock.send).toHaveBeenCalledTimes(11);
});

it("prevents an attacker from keeping the real owner refused via per-email send limits", async () => {
  vi.useFakeTimers();
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  const owner = "owner@example.test";

  // Attacker exhausts both the 5-send burst and growing cooldown for the owner's email
  // from their IP (and even across multiple attacker IPs).
  for (const attackerIp of ["198.51.100.10", "198.51.100.11"]) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": attackerIp,
    });
    for (let i = 0; i < 5; i++) {
      expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });
    }
    expect(await sendSignInLink(owner, "/create")).toMatchObject({
      ok: false,
      code: "rate_limited",
    });
  }

  // Real owner on a different IP is never refused and gets their code immediately.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.20",
  });
  expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });
  expect(mock.send).toHaveBeenCalledTimes(11);
});

it("resolves clientAddress from forwarding headers only when MELLODIFAI_TRUSTED_PROXY is configured and keys IPv6 by /64 (T53 item 1)", () => {
  const forged = new Headers({
    "cf-connecting-ip": "198.51.100.1",
    "x-real-ip": "198.51.100.2",
    "x-forwarded-for": "198.51.100.3, 198.51.100.4",
  });

  // Unset or unrecognized proxy config: ignore all forwarding headers and share the "local" bucket.
  expect(clientAddress(forged, {})).toBe("local");
  expect(clientAddress(forged, { MELLODIFAI_TRUSTED_PROXY: "bogus" })).toBe(
    "local",
  );

  // Configured trusted proxy trusts only its matching header and falls back to "local".
  expect(
    clientAddress(forged, {
      MELLODIFAI_TRUSTED_PROXY: "cloudflare",
    }),
  ).toBe("198.51.100.1");
  expect(
    clientAddress(new Headers({ "x-real-ip": "198.51.100.2" }), {
      MELLODIFAI_TRUSTED_PROXY: "cloudflare",
    }),
  ).toBe("local");
  expect(
    clientAddress(forged, {
      MELLODIFAI_TRUSTED_PROXY: "x-real-ip",
    }),
  ).toBe("198.51.100.2");
  expect(
    clientAddress(forged, {
      MELLODIFAI_TRUSTED_PROXY: "x-forwarded-for",
    }),
  ).toBe("198.51.100.4");

  // IPv4-mapped IPv6 addresses unmap to IPv4.
  expect(
    clientAddress(new Headers({ "x-forwarded-for": "::ffff:203.0.113.9" }), {
      MELLODIFAI_TRUSTED_PROXY: "x-forwarded-for",
    }),
  ).toBe("203.0.113.9");
  expect(
    clientAddress(new Headers({ "x-forwarded-for": "::ffff:cb00:7109" }), {
      MELLODIFAI_TRUSTED_PROXY: "x-forwarded-for",
    }),
  ).toBe("203.0.113.9");

  // IPv6 addresses in the same /64 share one bucket; a different /64 gets its own.
  expect(
    clientAddress(
      new Headers({ "cf-connecting-ip": "2001:db8:abcd:0012::1" }),
      { MELLODIFAI_TRUSTED_PROXY: "cloudflare" },
    ),
  ).toBe("2001:db8:abcd:12::/64");
  expect(
    clientAddress(
      new Headers({
        "cf-connecting-ip": "2001:0DB8:ABCD:12:ffff:ffff:ffff:ffff",
      }),
      { MELLODIFAI_TRUSTED_PROXY: "cloudflare" },
    ),
  ).toBe("2001:db8:abcd:12::/64");
  expect(
    clientAddress(new Headers({ "cf-connecting-ip": "2001:db8:abcd:13::1" }), {
      MELLODIFAI_TRUSTED_PROXY: "cloudflare",
    }),
  ).toBe("2001:db8:abcd:13::/64");
});

it("ignores forged forwarding headers without trusted proxy config so rotating headers share one local bucket (T53 item 1)", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "");
  let blocked = 0;
  for (let i = 0; i < 30; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "cf-connecting-ip": `198.51.100.${(i % 250) + 1}`,
      "x-real-ip": `198.51.101.${(i % 250) + 1}`,
      "x-forwarded-for": `198.51.102.${(i % 250) + 1}`,
    });
    const res = await sendSignInLink(`attacker-${i}@example.test`, "/create");
    if (!res.ok) blocked += 1;
  }
  // All 30 requests fall into the single shared "local" bucket and stop at 15/hour.
  expect(blocked).toBe(15);
  expect(mock.send).toHaveBeenCalledTimes(15);
});

it("limits one IP sending 30 random emails without blocking another IP when trusted proxy is configured (T53 item 1)", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "cloudflare");
  let blockedFromAttacker = 0;
  for (let i = 0; i < 30; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "cf-connecting-ip": "198.51.100.10",
      // Rotating forged non-trusted headers must not bypass the cloudflare IP bucket.
      "x-real-ip": `198.51.101.${i + 1}`,
      "x-forwarded-for": `198.51.102.${i + 1}`,
    });
    const res = await sendSignInLink(`random-${i}@example.test`, "/create");
    if (!res.ok) blockedFromAttacker += 1;
  }
  // Attacker IP is capped after 15 requests/hour before reaching Supabase.
  expect(blockedFromAttacker).toBe(15);
  expect(mock.send).toHaveBeenCalledTimes(15);

  // A different client IP signing in with a real user is completely unaffected.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "cf-connecting-ip": "203.0.113.20",
  });
  expect(await sendSignInLink("real-user@example.test", "/create")).toEqual({
    ok: true,
  });
  expect(mock.send).toHaveBeenCalledTimes(16);
});

it("keys IPv6 clients by /64 prefix for both sends and code verification", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  const owner = "owner@example.test";

  // Rotating host addresses within one /64 still hits the 15/hour per-IP send cap.
  let blockedSends = 0;
  for (let i = 1; i <= 20; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `2001:db8:abcd:12::${i.toString(16)}`,
    });
    const res = await sendSignInLink(`user-${i}@example.test`, "/create");
    if (!res.ok) blockedSends += 1;
  }
  expect(blockedSends).toBe(5);
  expect(mock.send).toHaveBeenCalledTimes(15);

  // Rotating host addresses within one /64 also shares the 5-attempt code bucket.
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });
  let blockedCodes = 0;
  for (let i = 1; i <= 8; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `2001:db8:abcd:12:cafe::${i.toString(16)}`,
    });
    const res = await verifyEmailCode(owner, "000000", "/library");
    if (!res.ok && res.code === "rate_limited") blockedCodes += 1;
  }
  expect(blockedCodes).toBe(3);
  expect(mock.verify).toHaveBeenCalledTimes(5);

  // A client on a different /64 is unaffected.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "2001:db8:abcd:13::1",
  });
  expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });
  expect(mock.send).toHaveBeenCalledTimes(16);
});

it("keeps non-owner sends below GoTrue prod email_sent with headroom reserved so the owner still gets a code", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  vi.stubEnv("MELLODIFAI_OWNER_EMAIL", "owner@example.test");

  const prodGoTrueLimit = AUTH_ORIGINS.prod.emailSentPerHour;
  const expectedNonOwnerCap = nonOwnerInstallSendCap(prodGoTrueLimit, true);
  expect(expectedNonOwnerCap).toBeLessThan(prodGoTrueLimit);

  // Simulate GoTrue's install-wide prod auth.rate_limit.email_sent (30/hour).
  let goTrueSentThisHour = 0;
  mock.send.mockImplementation(async () => {
    if (goTrueSentThisHour >= prodGoTrueLimit) {
      return { error: { status: 429, code: "over_email_send_rate_limit" } };
    }
    goTrueSentThisHour += 1;
    return { error: null };
  });

  // Invalidate any prior owner code so only a real GoTrue send ({ error: null }) resets it.
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });
  for (let i = 1; i <= 10; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `198.51.100.${i}`,
    });
    await verifyEmailCode("owner@example.test", "000000", "/library");
  }

  // 3 attacker IPs try 15 sends each (45 non-owner attempts, more than GoTrue's 30/hour).
  for (let ipIndex = 1; ipIndex <= 3; ipIndex++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `198.51.100.${ipIndex}`,
    });
    for (let j = 0; j < 15; j++) {
      expect(
        await sendSignInLink(`flood-${ipIndex}-${j}@example.test`, "/create"),
      ).toEqual({ ok: true });
    }
  }
  expect(mock.send).toHaveBeenCalledTimes(expectedNonOwnerCap);
  expect(goTrueSentThisHour).toBe(expectedNonOwnerCap);

  // Another non-owner IP gets the same neutral answer without calling GoTrue.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.21",
  });
  expect(await sendSignInLink("other@example.test", "/create")).toEqual({
    ok: true,
  });
  expect(mock.send).toHaveBeenCalledTimes(expectedNonOwnerCap);

  // The configured owner uses the reserved GoTrue headroom, gets a fresh code, and can sign in.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.22",
  });
  expect(await sendSignInLink(" OWNER@EXAMPLE.TEST ", "/create")).toEqual({
    ok: true,
  });
  expect(mock.send).toHaveBeenCalledTimes(expectedNonOwnerCap + 1);
  expect(goTrueSentThisHour).toBe(expectedNonOwnerCap + 1);

  mock.verify.mockResolvedValue({ error: null });
  expect(
    await verifyEmailCode("owner@example.test", "654321", "/library"),
  ).toEqual({
    ok: true,
    destination: "/library",
  });
});

it("limits normalized emails to five send attempts per fifteen minutes", async () => {
  vi.useFakeTimers();
  vi.stubEnv("SITE_URL", "http://127.0.0.1:3210");
  mock.headers = new Headers({
    origin: "http://127.0.0.1:3210",
    host: "127.0.0.1:3210",
  });
  for (let i = 0; i < 5; i++)
    expect((await sendSignInLink(email, "/create")).ok).toBe(true);
  expect(
    await sendSignInLink(` ${email.toUpperCase()} `, "/create"),
  ).toMatchObject({ ok: false, code: "rate_limited" });
  expect(mock.send).toHaveBeenCalledTimes(5);
  vi.advanceTimersByTime(15 * 60_000);
  expect((await sendSignInLink(email, "/create")).ok).toBe(true);
});

it("refuses invalid input and an unapproved local origin before sending", async () => {
  expect(await sendSignInLink("not-email", "/create")).toMatchObject({
    ok: false,
    code: "validation",
  });
  mock.headers.set("origin", "http://localhost:4000");
  expect((await sendSignInLink(email, "/create")).ok).toBe(false);
  expect(mock.send).not.toHaveBeenCalled();
});

it("remote sign-in uses SITE_URL and a validated consent next", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  mock.headers.set("x-mdf-remote", "1");
  expect(await sendSignInLink(email, "/consent?uid=flow")).toEqual({
    ok: true,
  });
  expect(mock.send.mock.calls[0][0].options.emailRedirectTo).toBe(
    "https://app.mellodifai.com/auth/confirm?next=%2Fconsent%3Fuid%3Dflow",
  );
  await sendSignInLink(email, "https://evil.test");
  expect(mock.send.mock.calls[1][0].options.emailRedirectTo).toBe(
    "https://app.mellodifai.com/auth/confirm?next=%2Flogin",
  );
});

it("verifies a six-digit email OTP without a session and redirects safely", async () => {
  const result = await verifyEmailCode(email, "123456", "/library");
  expect(mock.verify).toHaveBeenCalledWith({
    email,
    token: "123456",
    type: "email",
  });
  expect(result.destination).toBe("/library");
  expect(mock.session).not.toHaveBeenCalled();
});

it("remote code verification permits only consent navigation", async () => {
  mock.headers.set("x-mdf-remote", "1");
  const result = await verifyEmailCode(email, "123456", "/library");
  expect(result.destination).toBe("/login");
});

it("validates and rate limits code guesses separately from sending", async () => {
  expect(await verifyEmailCode(email, "12345", "/create")).toMatchObject({
    ok: false,
    code: "validation",
  });
  expect(mock.verify).not.toHaveBeenCalled();
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });
  for (let i = 0; i < 5; i++)
    expect(await verifyEmailCode(email, "123456", "/create")).toMatchObject({
      ok: false,
      code: "unauthorized",
    });
  expect(await verifyEmailCode(email, "123456", "/create")).toMatchObject({
    ok: false,
    code: "rate_limited",
  });
  expect(await sendSignInLink(email, "/create")).toEqual({ ok: true });
  expect(
    (await verifyEmailCode(email, "123456", "/library")).destination,
  ).toBeUndefined();
});

it("counts failed code checks per client IP + email so wrong guesses from an attacker never lock out the real owner", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  const owner = "owner@example.test";

  // Attacker submits 5 wrong 6-digit codes from their IP.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "198.51.100.10",
  });
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });
  for (let i = 0; i < 5; i++) {
    expect(await verifyEmailCode(owner, "000000", "/library")).toMatchObject({
      ok: false,
      code: "unauthorized",
    });
  }
  // 6th attempt from the attacker IP is blocked before calling Supabase.
  expect(await verifyEmailCode(owner, "000000", "/library")).toMatchObject({
    ok: false,
    code: "rate_limited",
  });
  expect(mock.verify).toHaveBeenCalledTimes(5);

  // Real owner on a different IP verifies their real code immediately.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.20",
  });
  mock.verify.mockResolvedValue({ error: null });
  expect(await verifyEmailCode(owner, "654321", "/library")).toEqual({
    ok: true,
    destination: "/library",
  });
  expect(mock.verify).toHaveBeenCalledTimes(6);
});

it("reserves code verification attempts before verifyOtp so 10 concurrent guesses only allow 5 through", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "198.51.100.50",
  });

  // Hold every verifyOtp call open until we explicitly release them so all 10
  // requests overlap in flight before any verifyOtp promise settles.
  let releaseVerify!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseVerify = resolve;
  });
  mock.verify.mockImplementation(async () => {
    await gate;
    return { error: { message: "invalid" } };
  });

  const pending = Array.from({ length: 10 }, (_, index) =>
    verifyEmailCode("race@example.test", String(100000 + index), "/library"),
  );
  // Let all 10 calls advance past headers() and reach either verifyOtp or rate_limited.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  releaseVerify();

  const results = await Promise.all(pending);
  expect(mock.verify).toHaveBeenCalledTimes(5);
  expect(
    results.filter((res) => !res.ok && res.code === "unauthorized"),
  ).toHaveLength(5);
  expect(
    results.filter((res) => !res.ok && res.code === "rate_limited"),
  ).toHaveLength(5);
});

it("invalidates the active code after 10 failures across all IPs without blocking new sends", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  const owner = "owner@example.test";

  // 10 distributed attacker IPs each submit 1 wrong code (never tripping the 5/IP cap).
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });
  for (let i = 1; i <= 10; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `198.51.100.${i}`,
    });
    expect(await verifyEmailCode(owner, "000000", "/library")).toMatchObject({
      ok: false,
      code: "unauthorized",
    });
  }
  expect(mock.verify).toHaveBeenCalledTimes(10);

  // Even from a fresh IP with the previously valid code, verification is rejected
  // before reaching verifyOtp because the active code is invalidated.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.20",
  });
  mock.verify.mockResolvedValue({ error: null });
  expect(await verifyEmailCode(owner, "654321", "/library")).toMatchObject({
    ok: false,
    code: "unauthorized",
  });
  expect(mock.verify).toHaveBeenCalledTimes(10);

  // A failed send (no fresh code issued by GoTrue) must not revive the invalidated code.
  mock.send.mockResolvedValueOnce({
    error: { status: 429, code: "over_email_send_rate_limit" },
  });
  expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });
  expect(await verifyEmailCode(owner, "654321", "/library")).toMatchObject({
    ok: false,
    code: "unauthorized",
  });
  expect(mock.verify).toHaveBeenCalledTimes(10);

  // Requesting a fresh code is never blocked and resets the counter so the owner can sign in.
  mock.send.mockResolvedValueOnce({ error: null });
  expect(await sendSignInLink(owner, "/create")).toEqual({ ok: true });
  expect(await verifyEmailCode(owner, "654321", "/library")).toEqual({
    ok: true,
    destination: "/library",
  });
  expect(mock.verify).toHaveBeenCalledTimes(11);
});

it("caps concurrent guesses across distinct IPs to 10 verifyOtp calls per email", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");

  let releaseVerify!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseVerify = resolve;
  });
  mock.verify.mockImplementation(async () => {
    await gate;
    return { error: { message: "invalid" } };
  });

  // Launch 15 concurrent guesses from 15 distinct IPs for the same email.
  const pending: Promise<unknown>[] = [];
  for (let i = 1; i <= 15; i++) {
    const ip = `198.51.100.${i}`;
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": ip,
    });
    const call = verifyEmailCode(
      "distributed@example.test",
      String(200000 + i),
      "/library",
    );
    // Let headers() resolve before mutating mock.headers for the next IP.
    await Promise.resolve();
    pending.push(call);
  }
  releaseVerify();

  await Promise.all(pending);
  expect(mock.verify).toHaveBeenCalledTimes(10);
});

it("checks the signup flag on each call and leaves login existing-user-only", async () => {
  for (const value of ["", "0", "true"]) {
    vi.stubEnv("MELLODIFAI_SIGNUP_OPEN", value);
    expect((await sendSignupLink(email, "/library")).ok).toBe(false);
  }
  expect(mock.send).not.toHaveBeenCalled();
  vi.stubEnv("MELLODIFAI_SIGNUP_OPEN", "1");
  expect((await sendSignupLink(email, "/library")).ok).toBe(true);
  await sendSignInLink(email, "/library");
  expect(
    mock.send.mock.calls.map(([args]) => args.options.shouldCreateUser),
  ).toEqual([true, false]);
});

it("caps per-IP (IPv6 /64) code checks across emails before reserving per-email buckets", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });

  // Rotating host addresses inside one IPv6 /64 try 25 distinct emails.
  let rateLimited = 0;
  for (let i = 1; i <= 25; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `2001:db8:abcd:12::${i.toString(16)}`,
    });
    const res = await verifyEmailCode(
      `spray-${i}@example.test`,
      "000000",
      "/library",
    );
    if (!res.ok && res.code === "rate_limited") rateLimited += 1;
  }
  expect(mock.verify).toHaveBeenCalledTimes(20);
  expect(rateLimited).toBe(5);

  // Email #21 was rejected before reserving emailCodeFailures, so a different IP
  // still has the full 10-attempt budget for email #21.
  mock.verify.mockClear();
  for (let ip = 1; ip <= 10; ip++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `2001:db8:abcd:${(0x20 + ip).toString(16)}::1`,
    });
    await verifyEmailCode("spray-21@example.test", "000000", "/library");
  }
  expect(mock.verify).toHaveBeenCalledTimes(10);
});

it("never refuses the configured owner email for sends or code checks when limit maps are full", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  vi.stubEnv("MELLODIFAI_OWNER_EMAIL", "owner@example.test");

  // Fill every send and verification limit map to capacity (10,000 active keys).
  for (let i = 0; i < RATE_LIMIT_MAX_KEYS; i++) {
    const attackerIp = `198.51.${Math.floor(i / 250)}.${i % 250}`;
    const attackerEmail = `fill-${i}@example.test`;
    const pairKey = `${attackerIp}|${attackerEmail}`;
    recordRateLimit(attackerIp, "signInIpHourly");
    recordRateLimit(pairKey, "signIn");
    recordEmailSendCooldown(pairKey);
    recordRateLimit(attackerIp, "signInCodeIp");
    recordRateLimit(pairKey, "signInCode");
    reserveEmailCodeAttempt(attackerEmail);
  }

  // A non-owner on a fresh IP is refused while the maps are full.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.50",
  });
  expect(await sendSignInLink("other@example.test", "/create")).toMatchObject({
    ok: false,
    code: "rate_limited",
  });
  expect(
    await verifyEmailCode("other@example.test", "123456", "/library"),
  ).toMatchObject({
    ok: false,
    code: "rate_limited",
  });
  expect(mock.send).not.toHaveBeenCalled();
  expect(mock.verify).not.toHaveBeenCalled();

  // The configured owner on a fresh IP still sends and verifies cleanly.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.51",
  });
  expect(await sendSignInLink(" OWNER@EXAMPLE.TEST ", "/create")).toEqual({
    ok: true,
  });
  expect(mock.send).toHaveBeenCalledTimes(1);

  expect(
    await verifyEmailCode(" OWNER@EXAMPLE.TEST ", "654321", "/library"),
  ).toEqual({
    ok: true,
    destination: "/library",
  });
  expect(mock.verify).toHaveBeenCalledTimes(1);
});

it("releases all code-check reservations in catch when verifyOtp throws", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-forwarded-for");
  const target = "owner@example.test";
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "203.0.113.60",
  });
  mock.verify.mockRejectedValue(new Error("GoTrue unavailable"));

  // 10 throwing attempts on the same email (exceeds 5/15m per IP+email and equals 10 per email).
  for (let i = 0; i < 10; i++) {
    expect(await verifyEmailCode(target, "123456", "/library")).toMatchObject({
      ok: false,
      code: "internal",
    });
  }
  // 15 more throwing attempts across other emails from the same IP (25 total > 20/h per IP).
  for (let i = 0; i < 15; i++) {
    expect(
      await verifyEmailCode(`other-${i}@example.test`, "123456", "/library"),
    ).toMatchObject({
      ok: false,
      code: "internal",
    });
  }
  expect(mock.verify).toHaveBeenCalledTimes(25);

  // Once GoTrue recovers, none of signInCodeIp, signInCode, or emailCodeFailures stayed used:
  // 5 real failures from the original IP plus 5 from other IPs all reach verifyOtp (10 total).
  mock.verify.mockClear();
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });
  for (let i = 0; i < 5; i++) {
    expect(await verifyEmailCode(target, "000000", "/library")).toMatchObject({
      ok: false,
      code: "unauthorized",
    });
  }
  expect(mock.verify).toHaveBeenCalledTimes(5);
  expect(await verifyEmailCode(target, "000000", "/library")).toMatchObject({
    ok: false,
    code: "rate_limited",
  });

  for (let i = 1; i <= 5; i++) {
    mock.headers = new Headers({
      origin: "https://app.mellodifai.com",
      host: "app.mellodifai.com",
      "x-forwarded-for": `198.51.100.${i}`,
    });
    expect(await verifyEmailCode(target, "000000", "/library")).toMatchObject({
      ok: false,
      code: "unauthorized",
    });
  }
  expect(mock.verify).toHaveBeenCalledTimes(10);

  // The 11th attempt from another IP is now blocked before verifyOtp because 10 real failures occurred.
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "x-forwarded-for": "198.51.100.99",
  });
  expect(await verifyEmailCode(target, "000000", "/library")).toMatchObject({
    ok: false,
    code: "unauthorized",
  });
  expect(mock.verify).toHaveBeenCalledTimes(10);
});

it("partitions production sends when multiple clients request the owner address first", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-real-ip");
  vi.stubEnv("MELLODIFAI_OWNER_EMAIL", email);
  mock.headers.set("origin", "https://app.mellodifai.com");
  const limit = AUTH_ORIGINS.prod.emailSentPerHour;
  for (let i = 0; i < limit; i++) {
    mock.headers.set("x-real-ip", `192.0.2.${i + 1}`);
    expect(await sendSignInLink(email, "/library")).toEqual({ ok: true });
  }
  expect(mock.send).toHaveBeenCalledTimes(10);
  for (let i = 0; i < limit; i++) {
    mock.headers.set("x-real-ip", `192.0.2.${i + 1}`);
    expect(await sendSignInLink("other@example.test", "/library")).toEqual({
      ok: true,
    });
  }
  expect(mock.send).toHaveBeenCalledTimes(limit);
});

it("allows a 21st successful code check from one IP", async () => {
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-real-ip");
  mock.headers.set("x-real-ip", "192.0.2.1");
  for (let i = 0; i <= 20; i++) {
    expect(
      await verifyEmailCode(`member-${i}@example.test`, "123456", "/library"),
    ).toEqual({
      ok: true,
      destination: "/library",
    });
  }
  expect(mock.verify).toHaveBeenCalledTimes(21);
});

it("admits 257 successful code checks from distinct /64s in one /48", async () => {
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-real-ip");
  for (let subnet = 0; subnet < 257; subnet++) {
    mock.headers.set("x-real-ip", `2001:db8:1:${subnet.toString(16)}::1`);
    expect(await verifyEmailCode(email, "123456", "/library")).toEqual({
      ok: true,
      destination: "/library",
    });
  }
  expect(mock.verify).toHaveBeenCalledTimes(257);
});

it("admits a sibling /64 after repeated per-IP refusals in one /48", async () => {
  vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-real-ip");
  mock.headers.set("x-real-ip", "2001:db8:1:1::1");
  mock.verify.mockResolvedValue({ error: { message: "invalid" } });
  for (let i = 0; i < 257; i++) {
    expect(
      await verifyEmailCode(`member-${i}@example.test`, "000000", "/library"),
    ).toMatchObject({ code: i < 20 ? "unauthorized" : "rate_limited" });
  }
  expect(mock.verify).toHaveBeenCalledTimes(20);

  mock.headers.set("x-real-ip", "2001:db8:1:2::1");
  mock.verify.mockResolvedValue({ error: null });
  expect(await verifyEmailCode(email, "123456", "/library")).toEqual({
    ok: true,
    destination: "/library",
  });
  expect(mock.verify).toHaveBeenCalledTimes(21);
});

it.each(["send", "verify"] as const)(
  "bounds %s entries across distinct /64s in one /48 for an hour",
  async (action) => {
    vi.useFakeTimers();
    vi.stubEnv("MELLODIFAI_TRUSTED_PROXY", "x-real-ip");
    mock.verify.mockResolvedValue({ error: { message: "invalid" } });
    const attempt = (prefix: string, subnet: number) => {
      mock.headers.set(
        "x-real-ip",
        `2001:db8:${prefix}:${subnet.toString(16)}::1`,
      );
      const address = `member-${subnet}@example.test`;
      return action === "send"
        ? sendSignInLink(address, "/library")
        : verifyEmailCode(address, "123456", "/library");
    };
    const admitted =
      action === "send" ? { ok: true } : { code: "unauthorized" };
    for (let i = 0; i < 256; i++) {
      expect(await attempt("1", i)).toMatchObject(admitted);
    }
    expect(await attempt("1", 256)).toMatchObject({ code: "rate_limited" });
    expect(await attempt("2", 256)).toMatchObject(admitted);
    vi.advanceTimersByTime(3_600_000);
    expect(await attempt("1", 256)).toMatchObject(admitted);
  },
);
