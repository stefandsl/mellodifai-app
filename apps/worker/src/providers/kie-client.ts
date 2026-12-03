import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { preflightPaidJob } from "../job-tools.js";

// kie.ai's jobs API for the endpoints the worker calls directly (the plain generation still goes
// through suno-remake/tools/kie.mjs): replace-section, upload-and-cover-audio and
// upload-and-extend-audio (docs.kie.ai/suno-api/*, checked 2026-11-01), the credit balance and
// the free file upload that gives kie a URL for audio on this PC (files are deleted after 24 h).
export const KIE_API = process.env.KIE_API_BASE ?? "https://api.kie.ai";
export const KIE_UPLOAD_API = "https://kieai.redpandaai.co";

export function kieKey(
  secrets: Readonly<Record<string, string | undefined>>,
): string {
  return secrets.KIE_API_KEY ?? "";
}

// kie answered and did not take the task: nothing was charged.
export class KieRefused extends Error {}
// The task ran and failed on kie's side.
export class KieFailed extends Error {}

export type KieTrack = {
  id?: string;
  url: string;
  duration?: number;
  title?: string;
  image?: string;
};

const DELIVERY_HOSTS = new Set([
  "cdn1.suno.ai",
  "cdn2.suno.ai",
  "tempfile.aiquickdraw.com",
]);

// Kie returns media URLs in task records. Keep every hop on known delivery hosts.
export async function readKieDelivery(
  url: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal | undefined,
  maxBytes: number,
): Promise<Buffer> {
  for (let redirects = 0; redirects <= 3; redirects++) {
    const target = new URL(url);
    if (
      target.protocol !== "https:" ||
      target.port ||
      target.username ||
      target.password ||
      !DELIVERY_HOSTS.has(target.hostname)
    )
      throw new Error("kie delivery URL is not trusted");
    const response = await fetchImpl(target, {
      redirect: "manual",
      ...(signal ? { signal } : {}),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects === 3)
        throw new Error("kie delivery redirect is invalid");
      url = new URL(location, target).href;
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw new Error(`kie delivery ${response.status}`);
    const length = Number(response.headers.get("content-length"));
    if (length > maxBytes) {
      await response.body?.cancel();
      throw new Error("kie delivery is too large");
    }
    if (!response.body) throw new Error("kie delivery has no body");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error("kie delivery is too large");
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, size);
  }
  throw new Error("kie delivery redirect is invalid");
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// The record layout differs between kie products: every object that carries an audio URL is a
// track (a port of kie.mjs findTracks), once per URL.
export function findTracks(node: unknown, found: KieTrack[] = []): KieTrack[] {
  if (Array.isArray(node)) {
    for (const item of node) findTracks(item, found);
  } else if (node && typeof node === "object") {
    const item = node as Record<string, unknown>;
    const url =
      item.audioUrl ??
      item.audio_url ??
      item.sourceAudioUrl ??
      item.source_audio_url;
    if (typeof url === "string" && url.startsWith("http")) {
      const id = item.id ?? item.audioId ?? item.audio_id;
      const image = item.image_url ?? item.imageUrl;
      found.push({
        url,
        ...(typeof id === "string" ? { id } : {}),
        ...(typeof item.duration === "number"
          ? { duration: item.duration }
          : {}),
        ...(typeof item.title === "string" ? { title: item.title } : {}),
        ...(typeof image === "string" ? { image } : {}),
      });
    }
    for (const value of Object.values(item))
      findTracks(
        typeof value === "string" && value.startsWith("{")
          ? safeJson(value)
          : value,
        found,
      );
  }
  return found.filter(
    (track, i, all) => all.findIndex((other) => other.url === track.url) === i,
  );
}

type Envelope = { code: number; msg?: string; data?: unknown };

export class KieClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => delay(ms),
  ) {
    if (!apiKey) throw new KieRefused("KIE_API_KEY is not set on this worker");
  }
  private async call(
    method: "GET" | "POST",
    url: string,
    body?: unknown,
  ): Promise<Envelope> {
    const response = await this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    const parsed = safeJson(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("kie response unreadable");
    const raw = parsed as Record<string, unknown>;
    const code =
      typeof raw.code === "number"
        ? raw.code
        : typeof raw.code === "string" && /^\d{3}$/u.test(raw.code)
          ? Number(raw.code)
          : Number.NaN;
    if (!Number.isInteger(code) || code < 100 || code > 599)
      throw new Error("kie response unreadable");
    const json = { ...raw, code } as Envelope;
    if (!response.ok || code !== 200) {
      const message = `kie ${new URL(url).pathname} answered ${response.status}/${code}: ${String(json.msg ?? "").slice(0, 200)}`;
      if (
        (response.ok || (response.status >= 400 && response.status < 500)) &&
        code >= 400 &&
        code < 500
      )
        throw new KieRefused(message);
      throw new Error(message);
    }
    return json;
  }
  async credits(): Promise<number> {
    const result = await this.call("GET", `${KIE_API}/api/v1/chat/credit`);
    const value = Number(result.data);
    if (!Number.isFinite(value)) throw new Error("kie balance unreadable");
    return value;
  }
  // A validated kie client error code throws KieRefused. Anything
  // else that goes wrong after the request left (a timeout, a dropped connection) is unknown and
  // throws a plain Error, so the caller never submits twice.
  async createTask(body: { model: string; input: Record<string, unknown> }) {
    try {
      await preflightPaidJob();
    } catch (cause) {
      throw new KieRefused(
        cause instanceof Error ? cause.message : String(cause),
      );
    }
    let result: Envelope;
    try {
      result = await this.call(
        "POST",
        `${KIE_API}/api/v1/jobs/createTask`,
        body,
      );
    } catch (error) {
      if (error instanceof KieRefused) throw error;
      throw new Error("kie submission state unknown, check the kie dashboard");
    }
    const taskId = (result.data as { taskId?: unknown } | undefined)?.taskId;
    if (typeof taskId !== "string" || !taskId)
      throw new Error("kie submission state unknown, check the kie dashboard");
    return taskId;
  }
  async record(taskId: string): Promise<{ state: string; data: unknown }> {
    const result = await this.call(
      "GET",
      `${KIE_API}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`,
    );
    const data = (result.data ?? {}) as { state?: unknown; status?: unknown };
    return { state: String(data.state ?? data.status ?? "unknown"), data };
  }
  // Polls a task until it succeeds (its tracks) or fails (KieFailed); a timeout is an Error
  // the job can retry for free, since the task id is kept.
  async wait(
    taskId: string,
    options: {
      signal?: AbortSignal;
      timeoutMs?: number;
      pollMs?: number;
      onState?: (state: string) => void;
    } = {},
  ): Promise<{ tracks: KieTrack[]; data: unknown }> {
    const deadline = Date.now() + (options.timeoutMs ?? 15 * 60_000);
    let last = "";
    while (Date.now() < deadline) {
      options.signal?.throwIfAborted();
      const { state, data } = await this.record(taskId);
      if (state !== last) {
        last = state;
        options.onState?.(state);
      }
      if (/success/iu.test(state)) return { tracks: findTracks(data), data };
      if (/fail|error/iu.test(state))
        throw new KieFailed(
          `kie task failed: ${JSON.stringify(data).slice(0, 300)}`,
        );
      await this.sleep(options.pollMs ?? 10_000);
    }
    throw new Error("kie task still pending: Retry checks again for free");
  }
  // Free upload of a local file; returns the URL kie can read for 24 hours.
  async upload(file: string, contentType: string): Promise<string> {
    const form = new FormData();
    form.append(
      "file",
      new Blob([await readFile(file)], { type: contentType }),
      basename(file),
    );
    form.append("uploadPath", "mellodifai");
    form.append("fileName", basename(file));
    const response = await this.fetchImpl(
      `${KIE_UPLOAD_API}/api/file-stream-upload`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(300_000),
      },
    );
    const json = (safeJson(await response.text()) ?? {}) as Envelope;
    const url = (json.data as { downloadUrl?: unknown } | undefined)
      ?.downloadUrl;
    if (!response.ok || typeof url !== "string" || !url.startsWith("http"))
      throw new Error(
        `kie upload failed (${response.status}/${json.code ?? "-"}): ${String(json.msg ?? "").slice(0, 200)}`,
      );
    return url;
  }
  async download(url: string, file: string, signal?: AbortSignal) {
    await writeFile(
      file,
      await readKieDelivery(url, this.fetchImpl, signal, 128 * 1024 * 1024),
    );
  }
}
