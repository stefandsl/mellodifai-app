import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { redirectUrl, safeNext } from "@/lib/redirect-url";
import { isRemote } from "@/lib/remote";
import { publicSiteEnabled } from "../../ops/lib/public-site";

export async function proxy(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const pathname = request.nextUrl.pathname;
  if (
    code &&
    request.method === "GET" &&
    pathname !== "/auth/confirm" &&
    !/^\/(api|_next)(\/|$)/u.test(pathname)
  ) {
    // Recover codes sent to Site URL when the auth redirect allowlist is incomplete.
    const callback = redirectUrl(request, "/auth/confirm");
    callback.searchParams.set("code", code);
    const next = request.nextUrl.searchParams.get("next");
    if (next)
      callback.searchParams.set(
        "next",
        safeNext(next, isRemote(request.headers)),
      );
    return NextResponse.redirect(callback);
  }
  const enabled = publicSiteEnabled();
  const headers = new Headers(request.headers);
  headers.delete("x-mdf-public-document");
  if (
    enabled &&
    (request.method === "GET" || request.method === "HEAD") &&
    headers.get("accept")?.includes("text/html")
  )
    headers.set("x-mdf-public-document", "1");
  let response = NextResponse.next({ request: { headers } });
  const supabase = createServerClient(
    process.env.SUPABASE_INTERNAL_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (entries) => {
          entries.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          headers.set("cookie", request.cookies.toString());
          response = NextResponse.next({ request: { headers } });
          entries.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // The public home page is for visitors; a signed-in user goes on to the studio.
  if (
    user &&
    pathname === "/" &&
    (request.method === "GET" || (enabled && request.method === "HEAD"))
  ) {
    const studio = NextResponse.redirect(redirectUrl(request, "/create"));
    if (enabled) {
      studio.headers.set("Cache-Control", "private, no-store");
      studio.headers.set("Vary", "Cookie");
    }
    for (const cookie of response.cookies.getAll()) studio.cookies.set(cookie);
    return studio;
  }
  if (
    !enabled &&
    ["/robots.txt", "/sitemap.xml", "/llms.txt", "/site/not-found"].includes(
      pathname,
    )
  ) {
    const missing = NextResponse.rewrite(new URL("/_not-found", request.url));
    for (const cookie of response.cookies.getAll()) missing.cookies.set(cookie);
    return missing;
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!api/(?:v1|mcp|health|transcribe)(?:/|$)|\\.well-known(?:/|$)|_next/static|_next/image|favicon.ico).*)",
  ],
};
