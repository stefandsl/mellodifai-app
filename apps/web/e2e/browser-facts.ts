import { writeFile } from "node:fs/promises";
import { STATUS_CODES } from "node:http";
import { test as base, type Page, type Request } from "@playwright/test";

const methods = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);

function routePattern(path: string) {
  if (["/", "/library", "/create", "/projects/new"].includes(path)) return path;
  if (/^\/projects\/[^/]+$/u.test(path)) return "/projects/[id]";
  for (const prefix of ["/_next/", "/media/", "/rest/v1/"]) {
    if (path.startsWith(prefix)) return `${prefix}*`;
  }
  return "other";
}

export function captureBrowserFacts(page: Page) {
  const requests: {
    route: string;
    method: string;
    status: number | "unknown";
  }[] = [];
  const byRequest = new WeakMap<Request, (typeof requests)[number]>();
  page.on("request", (request) => {
    const method = request.method();
    const fact: (typeof requests)[number] = {
      route: routePattern(new URL(request.url()).pathname),
      method: methods.has(method) ? method : "other",
      status: "unknown",
    };
    byRequest.set(request, fact);
    requests.push(fact);
    if (requests.length > 10) requests.shift();
  });
  page.on("response", (response) => {
    const fact = byRequest.get(response.request());
    const status = response.status();
    if (fact && Object.hasOwn(STATUS_CODES, status)) fact.status = status;
  });
  return async () => {
    const documentState = await page
      .evaluate(() => ({
        path: location.pathname,
        readyState: document.readyState,
      }))
      .catch(() => null);
    return {
      document: {
        route: routePattern(documentState?.path ?? ""),
        readyState: documentState?.readyState ?? "unknown",
      },
      requests,
    };
  };
}

export const testWithBrowserFacts = base.extend({
  page: async ({ page }, use, info) => {
    const capture = captureBrowserFacts(page);
    await use(page);
    if (info.status !== info.expectedStatus) {
      await writeFile(
        info.outputPath("browser-facts.json"),
        JSON.stringify(await capture()),
      );
    }
  },
});
