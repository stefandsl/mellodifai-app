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
  sendSignInLink,
  sendSignupLink,
  verifyEmailCode,
} from "@/lib/auth-email";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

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

it("gives the same rate-limited answer to known and unknown emails once the per-email hourly cap is reached (Finding 2)", async () => {
  vi.useFakeTimers();
  // dev/desktop per-email hourly limit is 2 (matching GoTrue auth.rate_limit.email_sent).
  for (let i = 0; i < 2; i++) {
    expect(await sendSignInLink("known@example.test", "/create")).toEqual({
      ok: true,
    });
    expect(await sendSignInLink("unknown@example.test", "/create")).toEqual({
      ok: true,
    });
  }
  expect(mock.send).toHaveBeenCalledTimes(4);

  // Even if GoTrue would return 429 for a known account and 422 otp_disabled for an unknown one,
  // the app-side per-email limiter runs before Supabase and returns the exact same message to both.
  mock.send.mockResolvedValueOnce({
    error: { status: 429, code: "over_email_send_rate_limit" },
  });
  const known = await sendSignInLink(" KNOWN@EXAMPLE.TEST ", "/create");
  mock.send.mockResolvedValueOnce({
    error: { status: 422, code: "otp_disabled" },
  });
  const unknown = await sendSignInLink("UNKNOWN@EXAMPLE.TEST", "/create");

  expect(known).toEqual(unknown);
  expect(known).toMatchObject({ ok: false, code: "rate_limited" });
  if (!known.ok) {
    expect(known.error).toContain("troppi codici");
    expect(known.error).toContain("un'ora");
  }
  expect(mock.send).toHaveBeenCalledTimes(4);

  vi.advanceTimersByTime(60 * 60_000);
  expect(await sendSignInLink("known@example.test", "/create")).toEqual({
    ok: true,
  });
});

it("limits one IP sending 30 random emails without blocking another IP signing in (Finding 2)", async () => {
  vi.stubEnv("SITE_URL", "https://app.mellodifai.com");
  mock.headers = new Headers({
    origin: "https://app.mellodifai.com",
    host: "app.mellodifai.com",
    "cf-connecting-ip": "198.51.100.10",
  });
  let blockedFromAttacker = 0;
  for (let i = 0; i < 30; i++) {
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
