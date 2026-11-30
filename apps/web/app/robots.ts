import type { MetadataRoute } from "next";
import { publicUrl } from "@/lib/site/public-url";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: [
        "/api/",
        "/auth/",
        "/consent",
        "/create",
        "/projects",
        "/settings",
        "/editor",
        "/library",
        "/credits",
        "/playlists",
        "/search",
        "/stems",
      ],
    },
    sitemap: publicUrl("/sitemap.xml"),
  };
}
