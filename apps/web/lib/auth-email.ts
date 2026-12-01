import { t } from "@mellodifai/shared";
import { headers } from "next/headers";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { getLocale } from "@/lib/locale";
import { rateLimit } from "@/lib/rate-limit";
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
      rateLimit: ({ email }) => rateLimit(email, "signIn").ok,
      async run({ email, next }) {
        let emailRedirectTo: string;
        let siteUrl: string;
        try {
          const requestHeaders = await headers();
          const env = signInEnvironment();
          siteUrl = env.siteUrl;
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
        // App-side install-wide hourly limit runs for every normalized email (known or unknown)
        // before Supabase, matching GoTrue's auth.rate_limit.email_sent without leaking existence.
        if (
          !rateLimit(siteUrl, "signInHourly", emailSentLimitForSite(siteUrl)).ok
        ) {
          return {
            ok: false,
            code: "rate_limited",
            error: t(await getLocale(), "auth.emailRateLimited"),
          };
        }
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
