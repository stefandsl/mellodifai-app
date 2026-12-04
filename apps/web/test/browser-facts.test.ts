import { EventEmitter } from "node:events";
import type { Page } from "@playwright/test";
import { expect, it } from "vitest";
import { captureBrowserFacts } from "../e2e/browser-facts";

it("captures only enumerated document and request facts, including an unanswered request", async () => {
  const page = Object.assign(new EventEmitter(), {
    evaluate: async (sample: () => unknown) => sample(),
  });
  const capture = captureBrowserFacts(page as unknown as Page);
  const request = (path: string, method: string) => {
    const req = {
      url: () => `http://localhost${path}`,
      method: () => method,
      headers: () => ({ private: "canary" }),
    };
    page.emit("request", req);
    return req;
  };
  const old = request("/create", "GET");
  for (let i = 0; i < 10; i++) request("/library", "GET");
  const project = request("/projects/canary?code=canary#canary", "POST");
  const pending = request("/canary", "canary");
  page.emit("response", { request: () => pending, status: () => 654321 });
  page.emit("response", { request: () => project, status: () => 503 });
  page.emit("response", { request: () => old, status: () => 201 });
  request("/media/canary", "GET");
  window.history.replaceState({}, "", "/projects/canary?code=canary");
  try {
    const facts = await capture();
    expect(facts.document).toEqual({
      route: "/projects/[id]",
      readyState: document.readyState,
    });
    expect(facts.requests).toHaveLength(10);
    expect(facts.requests.slice(-3)).toEqual([
      { route: "/projects/[id]", method: "POST", status: 503 },
      { route: "other", method: "other", status: "unknown" },
      { route: "/media/*", method: "GET", status: "unknown" },
    ]);
    expect(JSON.stringify(facts)).not.toContain("canary");
  } finally {
    window.history.replaceState({}, "", "/");
  }
});
