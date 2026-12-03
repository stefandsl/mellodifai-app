import { t } from "@mellodifai/shared";
import { type NextRequest, NextResponse } from "next/server";
import {
  sendSignInLink,
  sendSignupLink,
  verifyEmailCode,
} from "@/lib/auth-email";
import { isDesktopApp } from "@/lib/provider-keys";
import { redirectUrl, safeNext } from "@/lib/redirect-url";
import { isRemote } from "@/lib/remote";
import { signupOpen } from "@/lib/signup-policy";
import { DESKTOP_MAILPIT_PORT } from "../../../../ops/lib/auth-origins";
import { getRequestLocale, serveStaticAsset } from "./serve-static-site";

function desktopMailpitUrl(): string {
  return `http://127.0.0.1:${DESKTOP_MAILPIT_PORT}`;
}

function signup(request: NextRequest) {
  return request.nextUrl.pathname === "/signup";
}
function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
async function render(request: NextRequest, notice = "", email = "") {
  const lang = getRequestLocale(request);
  const page = signup(request)
    ? signupOpen()
      ? "signup-open"
      : "signup"
    : "login";
  const template = await serveStaticAsset(
    request,
    `${page}-${lang}.html`,
    "text/html; charset=utf-8",
    { cacheControl: "private, no-store", varyCookie: true },
  );
  if (!template.ok) return template;
  const query = request.nextUrl.searchParams;
  const message = query.get("message");
  const alert = message
    ? t(
        lang,
        message === "invalid-link" ? "auth.invalidLink" : "auth.notAllowed",
      )
    : "";
  const next = query.get("next")?.slice(0, 2048);
  let html = (await template.text())
    .replace(
      /(<p[^>]*data-auth-alert="true"[^>]*>)/u,
      (_, tag) => tag + escapeHtml(alert),
    )
    .replace(/(<p role="status"[^>]*>)/u, (_, tag) => tag + escapeHtml(notice))
    .replace('id="email"', () => `id="email" value="${escapeHtml(email)}"`);
  if (next)
    html = html.replace(
      /(<a(?=[^>]*data-auth-switch="true")[^>]*href="[^"]+)"/u,
      (_, prefix) =>
        `${prefix}?${escapeHtml(new URLSearchParams({ next }).toString())}"`,
    );
  if (page === "login" && isDesktopApp()) {
    html = html.replace(
      /<a\b[^>]*\bdata-auth-switch="true"[^>]*>[\s\S]*?<\/a>/u,
      "",
    );
    const dest = safeNext(next ?? "", isRemote(request.headers));
    const desktopError = query.get("desktop_error");
    html = html.replace(
      /(<p[^>]*data-auth-subtitle="true"[^>]*>)[\s\S]*?(<\/p>)/u,
      (_, open, close) =>
        `${open}${escapeHtml(t(lang, "auth.desktopSubtitle"))}${close}`,
    );
    if (desktopError === "no-owner") {
      const noOwnerBlock = [
        '<section class="auth-desktop-fallback" data-auth-desktop="true" data-desktop-error="no-owner">',
        `<p class="auth-desktop-title">${escapeHtml(t(lang, "auth.desktopNoOwnerTitle"))}</p>`,
        `<p>${escapeHtml(t(lang, "auth.desktopNoOwnerHint"))}</p>`,
        "</section>",
      ].join("");
      html = html.replace(
        /<form[^>]*data-auth-form="true"[^>]*>[\s\S]*?<\/form>/u,
        () => noOwnerBlock,
      );
    } else if (desktopError === "link-failed") {
      const linkFailedBanner = [
        '<section class="auth-desktop-fallback" data-auth-desktop="true" data-desktop-error="link-failed">',
        `<p class="auth-desktop-title">${escapeHtml(t(lang, "auth.desktopLinkFailedTitle"))}</p>`,
        `<p>${escapeHtml(t(lang, "auth.desktopLinkFailedHint"))}</p>`,
        "</section>",
      ].join("");
      html = html.replace(
        /(<form[^>]*data-auth-form="true"[^>]*>)([\s\S]*?)(<\/form>)/u,
        (_, open, inner, close) =>
          `${linkFailedBanner}${open}<input type="hidden" name="desktop_fallback" value="1" />${inner}${close}<p class="auth-desktop-inbox">${escapeHtml(t(lang, "auth.desktopLocalInbox"))} <a href="${desktopMailpitUrl()}" target="_blank" rel="noreferrer">Mailpit</a></p>`,
      );
    } else {
      const desktopBlock = [
        '<section class="auth-desktop-fallback" data-auth-desktop="true">',
        `<p class="auth-desktop-title">${escapeHtml(t(lang, "auth.desktopAction"))}</p>`,
        `<p>${escapeHtml(t(lang, "auth.desktopHint"))}</p>`,
        `<a class="auth-desktop-retry" href="${escapeHtml(dest)}">${escapeHtml(t(lang, "auth.desktopRetry"))}</a>`,
        "</section>",
      ].join("");
      html = html.replace(
        /<form[^>]*data-auth-form="true"[^>]*>[\s\S]*?<\/form>/u,
        () => desktopBlock,
      );
    }
  }
  if (
    page === "login" &&
    process.env.NODE_ENV === "development" &&
    !isDesktopApp()
  ) {
    const host = /^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/u.exec(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    )?.[1];
    if (host)
      html = html.replace(
        "</form>",
        () =>
          `</form><p>${escapeHtml(t(lang, "auth.devInbox"))} <a href="http://${host}:54324" target="_blank" rel="noreferrer">Mailpit</a></p>`,
      );
  }
  return new NextResponse(html, { headers: template.headers });
}
export async function getAuthPage(request: NextRequest) {
  return render(request);
}

export async function postAuthPage(request: NextRequest) {
  const origin = request.headers.get("origin");
  let expected: string;
  try {
    expected = redirectUrl(request, "/login").origin;
  } catch {
    return new NextResponse(null, { status: 403 });
  }
  if (!expected || origin !== expected || (signup(request) && !signupOpen()))
    return new NextResponse(null, { status: 403 });
  if (
    request.headers.get("content-type")?.split(";")[0] !==
    "application/x-www-form-urlencoded"
  )
    return new NextResponse(null, { status: 415 });
  // This form has two short input fields. Bound the body before decoding it.
  const reader = request.body?.getReader();
  if (!reader) return new NextResponse(null, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 4096) {
      await reader.cancel();
      return new NextResponse(null, { status: 413 });
    }
    chunks.push(value);
  }
  const fields = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  const email = fields.get("email") ?? "";
  const next = request.nextUrl.searchParams.get("next") ?? "";
  const intent = fields.get("intent");
  if (intent !== "verify" && intent !== "send")
    return new NextResponse(null, { status: 400 });
  if (
    !signup(request) &&
    isDesktopApp() &&
    request.nextUrl.searchParams.get("desktop_error") !== "link-failed" &&
    fields.get("desktop_fallback") !== "1"
  ) {
    const notice = t(getRequestLocale(request), "auth.desktopHint");
    if (request.headers.get("accept") === "application/json")
      return NextResponse.json(
        { notice },
        { headers: { "Cache-Control": "no-store" } },
      );
    return render(request, notice, email);
  }
  const result =
    intent === "verify"
      ? await verifyEmailCode(email, fields.get("code") ?? "", next)
      : await (signup(request) ? sendSignupLink : sendSignInLink)(email, next);
  const destination =
    "destination" in result && typeof result.destination === "string"
      ? result.destination
      : undefined;
  const notice = result.ok
    ? t(getRequestLocale(request), "auth.sent")
    : result.error;
  if (request.headers.get("accept") === "application/json")
    return NextResponse.json(
      { notice, destination },
      { headers: { "Cache-Control": "no-store" } },
    );
  if (destination)
    return new NextResponse(null, {
      status: 303,
      headers: { Location: destination, "Cache-Control": "no-store" },
    });
  return render(request, notice, email);
}
