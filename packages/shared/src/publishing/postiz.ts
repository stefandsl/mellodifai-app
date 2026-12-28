import { execFile } from "node:child_process";
import { lookup } from "node:dns";
import { openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { Agent } from "undici";
import { z } from "zod";
import { mediaTool } from "../media-tools.js";
import {
  PLATFORMS,
  type Platform,
  type PostDraft,
  type ProviderStatus,
  type PublishingProvider,
} from "./provider.js";
import { POSTIZ_RULES } from "./rules.js";

export type PostizConfig = { url: string; key: string };
export class PostizError extends Error {
  constructor(
    readonly code: string,
    readonly rejected = false,
  ) {
    super(code);
  }
}

export function configPath(owner: string) {
  const root = process.env.MELLODIFAI_ROOT;
  if (!root || !isAbsolute(root) || !z.uuid().safeParse(owner).success)
    throw new PostizError("postiz_missing");
  return join(root, "config", "publishing", `${owner}.env`);
}
export async function savedConfig(owner: string): Promise<PostizConfig> {
  try {
    const lines = (await readFile(configPath(owner), "utf8"))
      .trimEnd()
      .split(/\r?\n/);
    const url = lines.find((line) => line.startsWith("POSTIZ_URL="))?.slice(11);
    const key = lines
      .find((line) => line.startsWith("POSTIZ_API_KEY="))
      ?.slice(15);
    if (url && key) return { url, key };
  } catch {}
  throw new PostizError("postiz_missing");
}

// BlockList also matches IPv4 subnets against IPv4-mapped IPv6 literals.
const nonPublic = new BlockList();
nonPublic.addSubnet("0.0.0.0", 8);
nonPublic.addSubnet("10.0.0.0", 8);
nonPublic.addSubnet("127.0.0.0", 8);
nonPublic.addSubnet("169.254.0.0", 16);
nonPublic.addSubnet("172.16.0.0", 12);
nonPublic.addSubnet("192.168.0.0", 16);
nonPublic.addSubnet("100.64.0.0", 10);
nonPublic.addSubnet("192.0.0.0", 24);
nonPublic.addSubnet("198.18.0.0", 15);
nonPublic.addSubnet("224.0.0.0", 4);
nonPublic.addSubnet("240.0.0.0", 4);
nonPublic.addSubnet("::", 96, "ipv6");
nonPublic.addSubnet("64:ff9b::", 96, "ipv6");
nonPublic.addSubnet("2002::", 16, "ipv6");
nonPublic.addSubnet("ff00::", 8, "ipv6");
nonPublic.addSubnet("fc00::", 7, "ipv6");
nonPublic.addSubnet("fe80::", 10, "ipv6");

function blockedAddress(address: string) {
  return nonPublic.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

// Validate the answers returned to the socket, including every auto-family candidate.
function guardedLookup(resolve: LookupFunction): LookupFunction {
  return (hostname, options, callback) =>
    resolve(hostname, options, (err, result, family) => {
      if (err) return callback(err, "");
      const blocked =
        typeof result === "string"
          ? blockedAddress(result)
          : result.some(({ address }) => blockedAddress(address));
      if (blocked) return callback(new PostizError("postiz_url"), "");
      callback(null, result, family);
    });
}

const hostedAgent = new Agent({ connect: { lookup: guardedLookup(lookup) } });
const desktopInstall = () => process.env.MDF_DESKTOP === "1";

export function publicBase(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PostizError("postiz_url");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  const desktop = desktopInstall();
  const localHttp =
    desktop &&
    url.protocol === "http:" &&
    (isIP(host)
      ? blockedAddress(host)
      : !host.includes(".") ||
        /\.(?:localhost|local|lan|home\.arpa)$/.test(host));
  if (
    (url.protocol !== "https:" && !localHttp) ||
    (!desktop &&
      (host === "localhost" ||
        host.endsWith(".localhost") ||
        (isIP(host) !== 0 && blockedAddress(host)))) ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    (process.env.WORKER_FAKE === "1" &&
      !(url.protocol === "http:" && url.hostname === "localhost"))
  )
    throw new PostizError("postiz_url");
  const base = url.href.replace(/\/+$/, "");
  return base.endsWith("/public/v1") ? base : `${base}/public/v1`;
}
const identifier = z.string().regex(/^[\w-]{1,160}$/);
const integration = z.object({
  id: identifier,
  identifier: z.string(),
  name: z.string(),
  disabled: z.boolean().optional(),
  reconnectSuggested: z.boolean().optional(),
});
function platformFor(name: string) {
  if (name === "instagram-standalone") return "instagram";
  if (name === "linkedin-page") return "linkedin";
  return PLATFORMS.find((platform) => platform === name);
}

const MAX_STATUS_PAGES = 10;
const postsPage = z.object({
  hasMore: z.boolean().optional(),
  posts: z.array(
    z.object({
      id: z.string(),
      state: z.string(),
      releaseURL: z.string().nullish(),
    }),
  ),
});

export class PostizProvider implements PublishingProvider {
  readonly id = "postiz";
  constructor(
    private readonly config: PostizConfig,
    private readonly timeout = 60_000,
  ) {}
  private async request<T>(
    path: string,
    schema: z.ZodType<T>,
    init: RequestInit = {},
  ) {
    if (this.config.key.length < 16) throw new PostizError("postiz_auth");
    const base = publicBase(this.config.url);
    try {
      const options = {
        ...init,
        headers: { ...init.headers, Authorization: this.config.key },
        redirect: "error" as const,
        cache: "no-store" as const,
        dispatcher: desktopInstall() ? undefined : hostedAgent,
        signal: AbortSignal.timeout(this.timeout),
      };
      const response = await fetch(base + path, options);
      if (!response.ok) {
        const denied = response.status === 401 || response.status === 403;
        const refused =
          denied || [400, 413, 422, 429].includes(response.status);
        throw new PostizError(
          denied
            ? "postiz_auth"
            : refused
              ? "postiz_rejected"
              : "postiz_unavailable",
          refused,
        );
      }
      if (!response.body) throw new PostizError("postiz_response");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1024 * 1024) {
          await reader.cancel();
          throw new PostizError("postiz_response");
        }
        chunks.push(value);
      }
      const raw: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (JSON.stringify(raw).includes(this.config.key))
        throw new PostizError("postiz_response");
      return schema.parse(raw);
    } catch (e) {
      if (e instanceof PostizError) throw e;
      throw new PostizError("postiz_unavailable");
    }
  }
  async accounts() {
    const rows = await this.request("/integrations", z.array(integration));
    return rows.flatMap((row) => {
      const platform = platformFor(row.identifier);
      return platform
        ? [
            {
              platform,
              accountId: row.id,
              label: row.name,
              healthy: !row.disabled && !row.reconnectSuggested,
              identifier: row.identifier,
            },
          ]
        : [];
    });
  }
  async platforms(): Promise<Platform[]> {
    return [...new Set((await this.accounts()).map((a) => a.platform))];
  }
  async validate(draft: PostDraft) {
    const rules = POSTIZ_RULES[draft.platform];
    if (
      draft.platform === "youtube" &&
      ((draft.title?.trim().length ?? 0) < 2 ||
        (draft.title?.length ?? 0) > 100)
    )
      return ["postiz_rules"];
    if (Array.from(draft.caption).length > rules.captionMax)
      return ["postiz_rules"];
    try {
      const { stdout } = await promisify(execFile)(
        mediaTool("ffprobe"),
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height:format=duration",
          "-of",
          "json",
          draft.renderId,
        ],
        {
          windowsHide: true,
          timeout: 15_000,
          env: {
            NODE_ENV: process.env.NODE_ENV ?? "production",
            SystemRoot: process.env.SystemRoot,
          },
        },
      );
      const video = z
        .object({
          streams: z
            .array(
              z.object({
                width: z.number().positive(),
                height: z.number().positive(),
              }),
            )
            .nonempty(),
          format: z.object({ duration: z.coerce.number().positive() }),
        })
        .parse(JSON.parse(stdout));
      const stream = video.streams[0];
      if (
        !stream ||
        !rules.formats.includes(
          stream.width === stream.height
            ? "square"
            : stream.width > stream.height
              ? "landscape"
              : "vertical",
        ) ||
        video.format.duration > rules.maxDurationSec
      )
        return ["postiz_rules"];
    } catch {
      return ["postiz_media"];
    }
    return [];
  }
  async stageMedia(draft: PostDraft) {
    const account = (await this.accounts()).find(
      (a) =>
        a.accountId === draft.accountId &&
        a.platform === draft.platform &&
        a.healthy,
    );
    if (!account) throw new PostizError("postiz_account");
    const file = await openAsBlob(draft.renderId, { type: "video/mp4" });
    if (!file.size || file.size > POSTIZ_RULES[draft.platform].maxBytes)
      throw new PostizError("postiz_rules");
    const form = new FormData();
    form.set("file", file, "video.mp4");
    const upload = await this.request(
      "/upload",
      z.object({ id: identifier, path: z.string().min(1) }),
      { method: "POST", body: form },
    );
    return {
      mediaRef: JSON.stringify({ upload, identifier: account.identifier }),
    };
  }
  async postNow(
    draft: PostDraft,
    media: { mediaRef: string },
    _attemptId: string,
  ) {
    const staged = JSON.parse(media.mediaRef);
    const settings: Record<string, unknown> = { __type: staged.identifier };
    if (draft.platform === "youtube")
      Object.assign(settings, {
        title: draft.title,
        type: "public",
        selfDeclaredMadeForKids: "no",
        made_with_ai: draft.aiGenerated,
        tags: draft.hashtags.map((value) => ({ value, label: value })),
      });
    if (draft.platform === "x") settings.who_can_reply_post = "everyone";
    if (draft.platform === "instagram") settings.post_type = "post";
    if (draft.platform === "pinterest")
      Object.assign(settings, {
        board: draft.platformExtras.board,
        title: draft.title,
      });
    if (draft.platform === "tiktok")
      Object.assign(settings, {
        title: draft.title,
        privacy_level: "PUBLIC_TO_EVERYONE",
        duet: false,
        stitch: false,
        comment: true,
        autoAddMusic: "no",
        brand_content_toggle: false,
        brand_organic_toggle: false,
        video_made_with_ai: true,
        content_posting_method: "DIRECT_POST",
      });
    const date = new Date().toISOString();
    const rows = await this.request(
      "/posts",
      z.array(z.object({ postId: identifier, integration: identifier })),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "now",
          date,
          shortLink: false,
          tags: [],
          posts: [
            {
              integration: { id: draft.accountId },
              value: [{ content: draft.caption, image: [staged.upload] }],
              settings,
            },
          ],
        }),
      },
    );
    const post = rows.find((p) => p.integration === draft.accountId);
    if (!post) throw new PostizError("postiz_response");
    return { externalId: `${date}|${post.postId}` };
  }
  async status(
    _attemptId: string,
    externalId?: string,
  ): Promise<ProviderStatus> {
    if (!externalId) return "unknown";
    const [date, id] = externalId.split("|");
    const start = new Date(Date.parse(date ?? "") - 86400000);
    if (!id || !Number.isFinite(start.getTime())) return "unknown";
    const range = new URLSearchParams({
      startDate: start.toISOString(),
      endDate: new Date(start.getTime() + 3 * 86400000).toISOString(),
    });
    for (let page = 0; page < MAX_STATUS_PAGES; page++) {
      range.set("page", String(page));
      const result = await this.request(`/posts?${range}`, postsPage);
      const post = result.posts.find((row) => row.id === id);
      if (!post) {
        if (result.hasMore && result.posts.length) continue;
        return "unknown";
      }
      const state = post.state;
      if (
        state === "PUBLISHED" &&
        post.releaseURL &&
        z.httpUrl().safeParse(post.releaseURL).success
      )
        return { state: "published", url: post.releaseURL };
      return state === "PUBLISHED"
        ? "published"
        : state === "ERROR"
          ? "failed"
          : state === "QUEUE"
            ? "pending"
            : "unknown";
    }
    return "unknown";
  }
}
