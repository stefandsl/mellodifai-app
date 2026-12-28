// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestCase, TestResult, TestStep } from "@playwright/test/reporter";
import { expect, it, vi } from "vitest";
import FirstNavigationReporter from "../e2e/first-navigation-reporter";

it("logs the first navigation started per route and keeps request values out of the report", () => {
  const reporter = new FirstNavigationReporter();
  const test = { parent: { project: () => ({ name: "firefox" }) } } as TestCase;
  const result = {} as TestResult;
  const step = (url: string, duration: number): TestStep => ({
    category: "pw:api",
    title: "Navigate",
    params: { url },
    duration,
    startTime: new Date(),
    steps: [],
    annotations: [],
    attachments: [],
    titlePath: () => ["Navigate"],
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const first = step("/projects/private-id/publish?token=private", 500);
    const second = step("/projects/another-id/publish", 20);
    const confirm = step("http://localhost/auth/confirm?code=private", 30);
    const unknown = step("/private-path", 10);
    for (const navigation of [first, second, confirm, unknown])
      reporter.onStepBegin(test, result, navigation);
    for (const navigation of [second, first, unknown, confirm])
      reporter.onStepEnd(test, result, navigation);
    expect(log.mock.calls).toEqual([
      [
        "E2E first navigation firefox /projects/[id]/publish: 500 ms (completed)",
      ],
      ["E2E first navigation firefox /auth/confirm: 30 ms (completed)"],
    ]);
    const appRoot = mkdtempSync(join(tmpdir(), "reporter-routes-"));
    try {
      const dir = join(
        appRoot,
        "(group)",
        "@drawer",
        "browse",
        "[[...optional]]",
      );
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "page.tsx"), "");
      for (const path of ["/browse", "/browse/private/segments"]) {
        const fixture = new FirstNavigationReporter({ appRoot });
        const navigation = step(path, 10);
        fixture.onStepBegin(test, result, navigation);
        fixture.onStepEnd(test, result, navigation);
      }
      expect(log.mock.calls.slice(2)).toEqual([
        [
          "E2E first navigation firefox /browse/[[...optional]]: 10 ms (completed)",
        ],
        [
          "E2E first navigation firefox /browse/[[...optional]]: 10 ms (completed)",
        ],
      ]);
    } finally {
      rmSync(appRoot, { recursive: true, force: true });
    }
  } finally {
    log.mockRestore();
  }
});
