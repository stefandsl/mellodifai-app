import type { Page, Response, TestInfo } from "@playwright/test";

const mediaHeaders: Record<string, RegExp> = {
  "content-type":
    /^(?:audio\/[a-z0-9.+-]+|application\/(?:octet-stream|json)|text\/(?:html|plain))$/iu,
  "content-length": /^\d+$/u,
  "content-range": /^bytes (?:\d+-\d+|\*)\/(?:\d+|\*)$/iu,
  "accept-ranges": /^(?:none|bytes)$/iu,
};

function mediaResponse(response: Response) {
  const values = response.headers();
  const headers: Record<string, string> = {};
  for (const [name, pattern] of Object.entries(mediaHeaders)) {
    const value =
      name === "content-type" ? values[name]?.split(";")[0] : values[name];
    if (value && pattern.test(value)) headers[name] = value;
  }
  return { status: response.status(), headers };
}

export function karaokeDiagnostics(page: Page) {
  const responses: ReturnType<typeof mediaResponse>[] = [];
  const record = (response: Response) => {
    const path = new URL(response.url()).pathname;
    if (
      response.request().resourceType() === "media" ||
      path.startsWith("/media/") ||
      path.startsWith("/storage/v1/object/sign/")
    )
      responses.push(mediaResponse(response));
  };
  page.on("response", record);
  let waiting = false;
  return {
    async duration(assertDuration: () => Promise<void>) {
      waiting = true;
      await assertDuration();
      waiting = false;
    },
    async finish(info: Pick<TestInfo, "attach">) {
      page.off("response", record);
      if (!waiting) return;
      const audio = await page
        .evaluate(() => {
          const el = document.querySelector("audio");
          if (!el) return null;
          const url = URL.canParse(el.currentSrc)
            ? new URL(el.currentSrc)
            : null;
          const redact = (value: string) =>
            value
              .replace(/\beyJ[\w-]*\.[\w-]+\.[\w-]+/gu, "[redacted]")
              .replace(
                /[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/giu,
                "[id]",
              );
          return {
            currentSrc:
              url && /^https?:$/u.test(url.protocol)
                ? url.origin + redact(url.pathname)
                : "",
            readyState: el.readyState,
            networkState: el.networkState,
            error: el.error && {
              code: el.error.code,
              // Decoder messages can include the failing signed request URL.
              message: redact(el.error.message.split(/[?#]/u)[0]),
            },
          };
        })
        .catch(() => null);
      const body = JSON.stringify({ audio, responses });
      await info.attach("karaoke-duration", {
        body,
        contentType: "application/json",
      });
      // CI's trace exporter drops attachment bodies. Preserve the same
      // sanitized diagnostics in the browser job log for the next failure.
      console.log(`Karaoke duration failure: ${body}`);
    },
  };
}
