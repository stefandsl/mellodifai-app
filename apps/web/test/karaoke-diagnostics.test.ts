import { EventEmitter } from "node:events";
import type { Page } from "@playwright/test";
import { expect, it, vi } from "vitest";
import { karaokeDiagnostics } from "../e2e/karaoke-diagnostics";

it("attaches sanitized audio state and media responses only for a failed duration wait", async () => {
  const events = new EventEmitter();
  const page = Object.assign(events, {
    evaluate: async (read: () => unknown) => read(),
  }) as unknown as Page;
  const attach = vi.fn();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const el = document.createElement("audio");
  document.body.append(el);
  const src =
    "https://storage.test/storage/v1/object/sign/ABCD1234-1234-5678-90ab-fedcba987654/eyJfixture.payload.signature/preview.wav";
  const sanitized =
    "https://storage.test/storage/v1/object/sign/[id]/[redacted]/preview.wav";
  Object.defineProperties(el, {
    currentSrc: { value: `${src}?token=private#private` },
    readyState: { value: 0 },
    networkState: { value: 3 },
    error: {
      value: { code: 4, message: `Cannot decode ${src}?token=private` },
    },
  });
  const reply = (
    path: string,
    type: string,
    status: number,
    headers: Record<string, string>,
  ) =>
    events.emit("response", {
      url: () => `https://storage.test${path}?token=private`,
      request: () => ({ resourceType: () => type }),
      status: () => status,
      headers: () => headers,
    });
  try {
    const success = karaokeDiagnostics(page);
    await success.duration(async () => {});
    await success.finish({ attach });
    expect(attach).not.toHaveBeenCalled();

    const failure = karaokeDiagnostics(page);
    reply("/page", "document", 200, {});
    reply("/media/preview.wav", "other", 307, {
      location: `${src}?token=private`,
    });
    reply("/preview.wav", "media", 206, {
      "content-type": "audio/wav; private",
      "accept-ranges": "bytes",
      "content-range": "bytes 0-127/128",
      "content-length": "128",
      "set-cookie": "private",
    });
    const error = new Error("duration was NaN");
    await expect(
      failure.duration(async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    await failure.finish({ attach });
    expect(attach).toHaveBeenCalledTimes(1);
    const [name, attachment] = attach.mock.calls[0];
    expect(name).toBe("karaoke-duration");
    expect(attachment.contentType).toBe("application/json");
    expect(JSON.parse(attachment.body)).toEqual({
      audio: {
        currentSrc: sanitized,
        readyState: 0,
        networkState: 3,
        error: { code: 4, message: `Cannot decode ${sanitized}` },
      },
      responses: [
        { status: 307, headers: {} },
        {
          status: 206,
          headers: {
            "content-type": "audio/wav",
            "content-range": "bytes 0-127/128",
            "content-length": "128",
            "accept-ranges": "bytes",
          },
        },
      ],
    });
    expect(log).toHaveBeenCalledWith(
      `Karaoke duration failure: ${attachment.body}`,
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
    expect(events.listenerCount("response")).toBe(0);
  } finally {
    el.remove();
    log.mockRestore();
  }
});
