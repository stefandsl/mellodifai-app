import { isIP } from "node:net";
import { t } from "@mellodifai/shared";
import { headers } from "next/headers";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { getLocale } from "@/lib/locale";
import {
  checkEmailSendCooldown,
  checkRateLimit,
  rateLimit,
  recordEmailSendCooldown,
  recordRateLimit,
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

const input = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  next: z.string().max(2048),
});

export type TrustedProxyMode =
  | "none"
  | "cloudflare"
  | "x-real-ip"
  | "x-forwarded-for";

export type AuthEmailRequestOptions = {
  socketAddress?: string | null;
};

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

function normalizeAddress(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const unmapped = trimmed.toLowerCase().startsWith("::ffff:")
    ? trimmed.slice(7)
    : trimmed;
  return isIP(unmapped) ? unmapped.toLowerCase() : null;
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
// Without a configured trusted proxy, ignore all forwarding headers and key on the socket address.
export function clientAddress(
  requestHeaders: Headers,
  socketAddress?: string | null,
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
  return normalizeAddress(socketAddress) ?? "local";
}

export async function sendSignInLink(
  email: string,
  next: string,
  options?: AuthEmailRequestOptions,
): Promise<ActionResult> {
  return requestLink(email, next, false, options);
}

export async function sendSignupLink(
  email: string,
  next: string,
  options?: AuthEmailRequestOptions,
): Promise<ActionResult> {
  if (!signupOpen())
    return {
      ok: false,
      code: "forbidden_scope",
      error: t(await getLocale(), "auth.notAllowed"),
    };
  return requestLink(email, next, true, options);
}

async function requestLink(
  email: string,
  next: string,
  shouldCreateUser: boolean,
  options?: AuthEmailRequestOptions,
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
          clientIp = clientAddress(requestHeaders, options?.socketAddress);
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
        // Limit per client IP, per normalized email (growing wait between codes, never a
        // 1-hour per-email lockout), and install-wide before Supabase so known and unknown
        // emails always get the same answer and one visitor cannot lock out other clients.
        const siteLimit = emailSentLimitForSite(siteUrl);
        const freeBurst = Math.min(5, siteLimit);
        const installWideCap = Math.max(300, siteLimit * 10);
        if (!checkRateLimit(clientIp, "signInIpHourly").ok) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.emailRateLimited"),
          };
        }
        if (
          !checkEmailSendCooldown(email, freeBurst).ok ||
          !checkRateLimit(email, "signIn").ok
        ) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.rateLimited"),
          };
        }
        if (!checkRateLimit(siteUrl, "signInHourly", installWideCap).ok) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.emailRateLimited"),
          };
        }
        recordRateLimit(clientIp, "signInIpHourly");
        recordEmailSendCooldown(email);
        recordRateLimit(email, "signIn");
        recordRateLimit(siteUrl, "signInHourly");
        try {
          const db = await createClient();
          await db.auth.signInWithOtp({
            email,
            options: { shouldCreateUser, emailRedirectTo },
          });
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
      rateLimit: ({ email }) => rateLimit(email, "signInCode").ok,
      async run({ email, code, next }) {
        let destination: string;
        try {
          const requestHeaders = await headers();
          destination = safeNext(next, isRemote(requestHeaders));
          const db = await createClient();
          const { error } = await db.auth.verifyOtp({
            email,
            token: code,
            type: "email",
          });
          if (error)
            return {
              ok: false,
              code: "unauthorized",
              error: t(await getLocale(), "auth.invalidCode"),
            };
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
