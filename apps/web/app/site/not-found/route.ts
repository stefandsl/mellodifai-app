import type { NextRequest } from "next/server";
import {
  getRequestLocale,
  serveStaticAsset,
} from "@/lib/site/serve-static-site";

export function GET(request: NextRequest) {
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
