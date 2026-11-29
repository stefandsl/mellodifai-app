import type { NextRequest } from "next/server";
import { requestOrigin } from "@/lib/redirect-url";
import { createClient } from "@/lib/supabase/server";
import { getRequestLocale, serveStaticAsset } from "./serve-static-site";
import { welcomeChoice, welcomeCopy } from "./welcome";

function go(path: string) {
  return new Response(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "private, no-store" },
  });
}

export async function welcomeRequest(request: NextRequest, ready = false) {
  const post = request.method === "POST";
  if (
    post &&
    request.headers.get("origin") !==
      requestOrigin(request.headers, request.url)
  ) {
    return new Response(null, { status: 403 });
  }
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return go("/login?next=%2Fwelcome");
  const { data: profile, error } = await db
    .from("profiles")
    .select("id")
    .eq("id", user.id)
    .maybeSingle();
  if (error) return new Response(null, { status: 503 });
  if (!profile) return go("/login?message=not-allowed");

  const saved = welcomeChoice(user.user_metadata.welcome_answer);
  if (ready && !saved) return go("/welcome");
  if (
    !post &&
    !ready &&
    saved &&
    request.nextUrl.searchParams.get("first") === "1"
  )
    return go("/create");
  let selected = saved;
  let status = 200;
  if (post) {
    const input = await request.formData().catch(() => null);
    selected = welcomeChoice(input?.get("answer"));
    if (!selected) status = 400;
    else {
      const { error } = await db.auth.updateUser({
        data: { welcome_answer: selected.id },
      });
      if (!error) return go("/welcome/ready");
      status = 503;
    }
  }
  const lang = getRequestLocale(request);
  const response = await serveStaticAsset(
    request,
    `welcome${ready ? "-ready" : ""}-${lang}.html`,
    "text/html; charset=utf-8",
    { cacheControl: "private, no-store", varyCookie: true },
  );
  if (!response.ok) return response;
  let html = await response.text();
  if (selected)
    html = html.replace(
      `data-choice="${selected.id}"`,
      `data-choice="${selected.id}" checked`,
    );
  if (status !== 200)
    html = html.replace(
      'class="welcome-status">',
      `class="welcome-status">${welcomeCopy[lang].error}`,
    );
  if (ready) {
    const name = user.user_metadata.first_name ?? user.user_metadata.full_name;
    if (typeof name === "string") {
      const first = name.trim().split(/\s+/u)[0].slice(0, 60);
      const safe = first
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      if (safe)
        html = html.replace(
          'data-welcome-name="true">',
          () => `data-welcome-name="true">, ${safe}`,
        );
    }
  }
  return new Response(html, { status, headers: response.headers });
}
