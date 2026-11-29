import type { MetadataRoute } from "next";
import { publicDirectory } from "@/lib/site/public-directory";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  return publicDirectory().map(({ url }) => ({ url }));
}
