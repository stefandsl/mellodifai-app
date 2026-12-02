import { isIP } from "node:net";
import { t } from "@mellodifai/shared";
import { headers } from "next/headers";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { getLocale } from "@/lib/locale";
import {
  checkEmailSendCooldown,
  checkRateLimit,
  recordEmailSendCooldown,
  recordRateLimit,
  reserveEmailCodeAttempt,
  reserveRateLimit,
  resetEmailCodeFailures,
} from "@/lib/rate-limit";
import {
  emailRedirect,
  requestOrigin,
  safeNext,
  signInEnvironment,
} from "@/lib/redirect-url";
import { isRemote } from "@/lib/remote";
import { remoteAction } from "@/lib/run-action";
import { signupOpen } from "@/lib/signup-policy";
import { createClient } from "@/lib/supabase/server";
import { emailSentLimitForSite } from "../../../ops/lib/auth-origins";

const emailSchema = z.string().trim().toLowerCase().email().max(254);

const input = z.object({
  email: emailSchema,
  next: z.string().max(2048),
});

export type TrustedProxyMode =
  | "none"
  | "cloudflare"
  | "x-real-ip"
  | "x-forwarded-for";

export function parseTrustedProxy(value: string | undefined): TrustedProxyMode {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === "cloudflare" ||
    normalized === "x-real-ip" ||
    normalized === "x-forwarded-for"
  )
    return normalized;
  return "none";
}

function expandIpv6Tokens(tokens: string[]): number[] {
  const groups: number[] = [];
  for (const token of tokens) {
    if (token.includes(".")) {
      const octets = token.split(".").map((part) => Number.parseInt(part, 10));
      groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
    } else {
      groups.push(Number.parseInt(token, 16));
    }
  }
  return groups;
}

function normalizeIpv6Key(address: string): string | null {
  let leftTokens: string[];
  let rightTokens: string[];
  if (address.includes("::")) {
    const [leftRaw, rightRaw] = address.split("::");
    leftTokens = leftRaw ? leftRaw.split(":") : [];
    rightTokens = rightRaw ? rightRaw.split(":") : [];
  } else {
    leftTokens = address.split(":");
    rightTokens = [];
  }
  const left = expandIpv6Tokens(leftTokens);
  const right = expandIpv6Tokens(rightTokens);
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  const groups = [...left, ...Array<number>(missing).fill(0), ...right];
  if (groups.length !== 8) return null;
  // Unmap IPv4-mapped IPv6 addresses (::ffff:0:0/96) to their IPv4 address.
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
  }
  // Key IPv6 clients by their /64 prefix so rotating host identifiers stays in one bucket.
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}

function normalizeAddress(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const family = isIP(trimmed);
  if (family === 4) return trimmed;
  if (family === 6) return normalizeIpv6Key(trimmed.toLowerCase());
  return null;
}

function rightmostForwardedAddress(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const entries = headerValue
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  for (let i = entries.length - 1; i >= 0; i--) {
    const valid = normalizeAddress(entries[i]);
    if (valid) return valid;
  }
  return null;
}

// Trust forwarding headers only when MELLODIFAI_TRUSTED_PROXY names the proxy in front.
// Next.js App Router routes do not expose the raw TCP socket address, so without a
// configured trusted proxy (loopback-only local dev, direct e2e, and Windows desktop)
// all forwarding headers are ignored and requests share one "local" bucket.
export function clientAddress(
  requestHeaders: Headers,
  env: Record<string, string | undefined> = process.env,
): string {
  const mode = parseTrustedProxy(env.MELLODIFAI_TRUSTED_PROXY);
  if (mode === "cloudflare") {
    const cfIp = normalizeAddress(requestHeaders.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  } else if (mode === "x-real-ip") {
    const realIp = normalizeAddress(requestHeaders.get("x-real-ip"));
    if (realIp) return realIp;
  } else if (mode === "x-forwarded-for") {
    const forwarded = rightmostForwardedAddress(
      requestHeaders.get("x-forwarded-for"),
    );
    if (forwarded) return forwarded;
  }
  return "local";
}

function configuredOwnerEmail(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const parsed = emailSchema.safeParse(env.MELLODIFAI_OWNER_EMAIL ?? "");
  return parsed.success ? parsed.data : null;
}

function clientEmailKey(clientIp: string, email: string): string {
  return `${clientIp}|${email}`;
}

export async function sendSignInLink(
  email: string,
  next: string,
): Promise<ActionResult> {
  return requestLink(email, next, false);
}

export async function sendSignupLink(
  email: string,
  next: string,
): Promise<ActionResult> {
  if (!signupOpen())
    return {
      ok: false,
      code: "forbidden_scope",
      error: t(await getLocale(), "auth.notAllowed"),
    };
  return requestLink(email, next, true);
}

async function requestLink(
  email: string,
  next: string,
  shouldCreateUser: boolean,
): Promise<ActionResult> {
  return remoteAction(
    {
      unauthenticated: true,
      input,
      // Checked inside run() in order so a blocked IP or cooldown never burns another bucket.
      rateLimit: () => true,
      async run({ email, next }) {
        let emailRedirectTo: string;
        let siteUrl: string;
        let clientIp: string;
        try {
          const requestHeaders = await headers();
          const env = signInEnvironment();
          siteUrl = env.siteUrl;
          clientIp = clientAddress(requestHeaders);
          emailRedirectTo = emailRedirect(
            requestHeaders.get("origin") ??
              requestOrigin(requestHeaders, env.siteUrl),
            env,
            isRemote(requestHeaders),
            next,
          );
        } catch {
          return {
            ok: false,
            code: "validation",
            error: t(await getLocale(), "error.validation"),
          };
        }
        // Limit per client IP (hourly), per client IP + normalized email (5 sends per
        // 15 minutes and growing wait between codes), and install-wide before Supabase
        // so known and unknown emails always get the same answer and one visitor cannot
        // lock out or keep refusing another client for the same address.
        const siteLimit = emailSentLimitForSite(siteUrl);
        const freeBurst = Math.min(5, siteLimit);
        const installWideCap = Math.max(300, siteLimit * 10);
        const emailBucket = clientEmailKey(clientIp, email);
        if (!checkRateLimit(clientIp, "signInIpHourly").ok) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.emailRateLimited"),
          };
        }
        if (
          !checkEmailSendCooldown(emailBucket, freeBurst).ok ||
          !checkRateLimit(emailBucket, "signIn").ok
        ) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.rateLimited"),
          };
        }
        // Let the install's configured owner skip the install-wide hourly cap so
        // distributed IPs exhausting 300/hour cannot lock the owner out. Drop
        // non-owner sends silently with the same neutral { ok: true } response so
        // the exemption cannot be probed as a response-based enumeration oracle.
        const isOwnerEmail = email === configuredOwnerEmail();
        const installCapAllowed =
          isOwnerEmail ||
          checkRateLimit(siteUrl, "signInHourly", installWideCap).ok;
        recordRateLimit(clientIp, "signInIpHourly");
        recordEmailSendCooldown(emailBucket);
        recordRateLimit(emailBucket, "signIn");
        if (!installCapAllowed) {
          return { ok: true };
        }
        if (!isOwnerEmail) {
          recordRateLimit(siteUrl, "signInHourly");
        }
        try {
          const db = await createClient();
          const sendResult = await db.auth.signInWithOtp({
            email,
            options: { shouldCreateUser, emailRedirectTo },
          });
          // Only clear per-email code failures when GoTrue actually issued a fresh code.
          if (!sendResult?.error) {
            resetEmailCodeFailures(email);
          }
        } catch {
          // Delivery, account refusals and upstream quotas must not reveal membership.
        }
        return { ok: true };
      },
    },
    { email, next },
  );
}

export async function verifyEmailCode(
  email: string,
  code: string,
  next: string,
): Promise<ActionResult & { destination?: string }> {
  let verifiedDestination: string | undefined;
  const result = await remoteAction(
    {
      unauthenticated: true,
      input: input.extend({ code: z.string().regex(/^\d{6}$/u) }),
      // Count code attempts per client IP + email and per email across all IPs
      // inside run() before awaiting verifyOtp so parallel guesses cannot race
      // the check and distributed guesses invalidate the active code without
      // ever blocking the owner from requesting a fresh one.
      rateLimit: () => true,
      async run({ email, code, next }) {
        let destination: string;
        try {
          const requestHeaders = await headers();
          const clientIp = clientAddress(requestHeaders);
          const codeBucket = clientEmailKey(clientIp, email);
          if (!checkRateLimit(codeBucket, "signInCode").ok) {
            return {
              ok: false,
              code: "rate_limited",
              error: t(await getLocale(), "error.rate_limited"),
            };
          }
          if (!reserveEmailCodeAttempt(email).ok) {
            return {
              ok: false,
              code: "unauthorized",
              error: t(await getLocale(), "auth.invalidCode"),
            };
          }
          const codeReservation = reserveRateLimit(codeBucket, "signInCode");
          if (!codeReservation.ok) {
            return {
              ok: false,
              code: "rate_limited",
              error: t(await getLocale(), "error.rate_limited"),
            };
          }
          destination = safeNext(next, isRemote(requestHeaders));
          const db = await createClient();
          const { error } = await db.auth.verifyOtp({
            email,
            token: code,
            type: "email",
          });
          if (error) {
            return {
              ok: false,
              code: "unauthorized",
              error: t(await getLocale(), "auth.invalidCode"),
            };
          }
          codeReservation.release();
          resetEmailCodeFailures(email);
        } catch {
          return {
            ok: false,
            code: "internal",
            error: t(await getLocale(), "auth.unavailable"),
          };
        }
        verifiedDestination = destination;
        return { ok: true };
      },
    },
    { email, code, next },
  );
  return verifiedDestination
    ? { ...result, destination: verifiedDestination }
    : result;
}
