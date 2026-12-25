import type { Platform, PlatformRules } from "./provider.js";

// YouTube Data API v3 limits (videos.insert snippet, thumbnails.set), checked 2026-11-19.
// The database (ops._publish_problems) enforces the same hard limits.
export const YOUTUBE_RULES: PlatformRules = {
  platform: "youtube",
  formats: ["landscape", "vertical"],
  maxDurationSec: 12 * 3600,
  maxBytes: 256 * 1024 ** 3,
  captionMax: 5000,
  titleMax: 100,
  tagsMax: 500,
  thumbnailTextMax: 60,
  firstComment: false,
  customThumbnail: true,
  aiDisclosureField: "containsSyntheticMedia",
  checkedAt: "2026-11-19",
};

// Owner decision 2026-11-19: YouTube only for now. The others show as "presto" in the dashboard.
export const ACTIVE_PLATFORMS: readonly Platform[] = ["youtube"];
export const SOON_PLATFORMS: readonly Platform[] = [
  "tiktok",
  "instagram",
  "facebook",
  "linkedin",
  "x",
  "threads",
  "pinterest",
  "bluesky",
];
export const PLATFORM_LABELS: Record<Platform, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  x: "X",
  threads: "Threads",
  pinterest: "Pinterest",
  bluesky: "Bluesky",
};

// Conservative video limits for the app's self-hosted Postiz route.
function videoRules(
  platform: Platform,
  captionMax: number,
  maxDurationSec: number,
  maxMiB: number,
  formats: PlatformRules["formats"] = ["vertical", "landscape", "square"],
): PlatformRules {
  return {
    platform,
    captionMax,
    maxDurationSec,
    maxBytes: maxMiB * 1024 ** 2,
    formats,
    firstComment: false,
    customThumbnail: false,
    checkedAt: "2026-12-25",
  };
}
export const POSTIZ_RULES: Record<Platform, PlatformRules> = {
  youtube: YOUTUBE_RULES,
  tiktok: videoRules("tiktok", 2200, 600, 512),
  instagram: videoRules("instagram", 2200, 900, 300),
  facebook: videoRules("facebook", 63206, 14400, 1024),
  linkedin: videoRules("linkedin", 3000, 600, 1024),
  x: videoRules("x", 280, 140, 512),
  threads: videoRules("threads", 500, 300, 1024),
  pinterest: videoRules("pinterest", 500, 900, 1024),
  bluesky: videoRules("bluesky", 300, 180, 100),
};
