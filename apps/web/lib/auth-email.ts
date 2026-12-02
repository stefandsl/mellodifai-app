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
import { normalizeRateLimitIp } from "../../../ops/lib/client-ip";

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

function rightmostForwardedAddress(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const entries = headerValue
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  for (let i = entries.length - 1; i >= 0; i--) {
    const valid = normalizeRateLimitIp(entries[i]);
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
    const cfIp = normalizeRateLimitIp(requestHeaders.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  } else if (mode === "x-real-ip") {
    const realIp = normalizeRateLimitIp(requestHeaders.get("x-real-ip"));
    if (realIp) return realIp;
  } else if (mode === "x-forwarded-for") {
    const forwarded = rightmostForwardedAddress(
      requestHeaders.get("x-forwarded-for"),
    );
    if (forwarded) return forwarded;
  }
  return "local";
}

/**
 * Non-owner install-wide hourly send cap kept strictly below GoTrue's
 * auth.rate_limit.email_sent when an owner email is configured so non-owner
 * traffic always leaves reserved GoTrue headroom for the owner.
 */
export function nonOwnerInstallSendCap(
  siteLimit: number,
  hasOwner: boolean,
): number {
  if (!hasOwner) return siteLimit;
  const ownerHeadroom = Math.min(10, Math.max(1, Math.floor(siteLimit / 3)));
  return Math.max(0, siteLimit - ownerHeadroom);
}

function configuredOwnerEmail(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const parsed = emailSchema.safeParse(env.MELLODIFAI_OWNER_EMAIL ?? "");
  return parsed.success ? parsed.data : null;
}

// clientAddress returns canonical IPv6 keys with four explicit hextets.
function ipv6Network(clientIp: string): string | null {
  return clientIp.endsWith("::/64")
    ? `${clientIp.split(":", 3).join(":")}::/48`
    : null;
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
        // 15 minutes and growing wait between codes), and install-wide below GoTrue's
        // auth.rate_limit.email_sent before Supabase so known and unknown emails get
        // the same answer and one visitor cannot keep another client refused for the
        // same address.
        const siteLimit = emailSentLimitForSite(siteUrl);
        const freeBurst = Math.min(5, siteLimit);
        const ownerEmail = configuredOwnerEmail();
        const isOwnerEmail = email === ownerEmail;
        const capacityOpts = { allowWhenFull: isOwnerEmail };
        const nonOwnerCap = nonOwnerInstallSendCap(
          siteLimit,
          ownerEmail !== null,
        );
        const emailBucket = clientEmailKey(clientIp, email);
        const network = ipv6Network(clientIp);
        if (
          (network &&
            !checkRateLimit(
              network,
              "signInNetworkHourly",
              undefined,
              capacityOpts,
            ).ok) ||
          !checkRateLimit(clientIp, "signInIpHourly", undefined, capacityOpts)
            .ok
        ) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.emailRateLimited"),
          };
        }
        if (
          !checkEmailSendCooldown(emailBucket, freeBurst, capacityOpts).ok ||
          !checkRateLimit(emailBucket, "signIn", undefined, capacityOpts).ok
        ) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.rateLimited"),
          };
        }
        if (network) recordRateLimit(network, "signInNetworkHourly");
        recordRateLimit(clientIp, "signInIpHourly");
        recordEmailSendCooldown(emailBucket);
        recordRateLimit(emailBucket, "signIn");
        // Anyone can request either address class. Charge its share before awaiting GoTrue.
        const installKey = isOwnerEmail ? `${siteUrl}|owner` : siteUrl;
        const installCap = isOwnerEmail ? siteLimit - nonOwnerCap : nonOwnerCap;
        if (!rateLimit(installKey, "signInHourly", installCap).ok) {
          return { ok: true };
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
      // Count code attempts per client IP across emails, per client IP + email,
      // and per email across all IPs inside run() before awaiting verifyOtp so
      // parallel guesses cannot race the checks, one subnet cannot fill the maps,
      // and throwing upstream calls release every reservation in catch.
      rateLimit: () => true,
      async run({ email, code, next }) {
        let destination: string;
        let networkReservation: { release: () => void } | undefined;
        let ipCodeReservation: { release: () => void } | undefined;
        let codeReservation: { release: () => void } | undefined;
        let emailCodeReservation: { release: () => void } | undefined;
        const releaseAll = () => {
          emailCodeReservation?.release();
          codeReservation?.release();
          ipCodeReservation?.release();
          networkReservation?.release();
        };
        try {
          const requestHeaders = await headers();
          const clientIp = clientAddress(requestHeaders);
          const isOwnerEmail = email === configuredOwnerEmail();
          const capacityOpts = { allowWhenFull: isOwnerEmail };
          const codeBucket = clientEmailKey(clientIp, email);

          // Enforce the per-IP (IPv6 /64) code-check cap across emails before
          // reserving per-email or per-IP+email buckets.
          const network = ipv6Network(clientIp);
          if (network) {
            const attempt = reserveRateLimit(
              network,
              "signInCodeNetwork",
              undefined,
              capacityOpts,
            );
            if (!attempt.ok) {
              return {
                ok: false,
                code: "rate_limited",
                error: t(await getLocale(), "error.rate_limited"),
              };
            }
            networkReservation = attempt;
          }
          const ipAttempt = reserveRateLimit(
            clientIp,
            "signInCodeIp",
            undefined,
            capacityOpts,
          );
          if (!ipAttempt.ok) {
            releaseAll();
            return {
              ok: false,
              code: "rate_limited",
              error: t(await getLocale(), "error.rate_limited"),
            };
          }
          ipCodeReservation = ipAttempt;

          const bucketAttempt = reserveRateLimit(
            codeBucket,
            "signInCode",
            undefined,
            capacityOpts,
          );
          if (!bucketAttempt.ok) {
            releaseAll();
            return {
              ok: false,
              code: "rate_limited",
              error: t(await getLocale(), "error.rate_limited"),
            };
          }
          codeReservation = bucketAttempt;

          const emailAttempt = reserveEmailCodeAttempt(
            email,
            undefined,
            capacityOpts,
          );
          if (!emailAttempt.ok) {
            releaseAll();
            return {
              ok: false,
              code: "unauthorized",
              error: t(await getLocale(), "auth.invalidCode"),
            };
          }
          emailCodeReservation = emailAttempt;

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
          networkReservation?.release();
          ipCodeReservation.release();
          codeReservation.release();
          resetEmailCodeFailures(email);
        } catch {
          releaseAll();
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
