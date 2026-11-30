import { notFound } from "next/navigation";
import type { NextRequest } from "next/server";
import {
  getRequestLocale,
  serveStaticAsset,
} from "@/lib/site/serve-static-site";
import { publicSiteEnabled } from "../../../../../ops/lib/public-site";

export function GET(request: NextRequest) {
  if (!publicSiteEnabled()) notFound();
  return serveStaticAsset(
    request,
    `public-not-found-${getRequestLocale(request)}.html`,
    "text/html; charset=utf-8",
    {
      status: 404,
      cacheControl: "private, no-cache",
      varyCookie: true,
    },
  );
}
