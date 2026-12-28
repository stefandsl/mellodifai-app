import { globSync } from "node:fs";
import { dirname, sep } from "node:path";
import type {
  Reporter,
  TestCase,
  TestResult,
  TestStep,
} from "@playwright/test/reporter";

// Only a pattern derived from the checked-in App Router tree may reach CI
// stdout. Navigation URLs can contain confirmation tokens and project IDs.
function routePatterns(root: URL | string) {
  return globSync(["**/page.tsx", "**/route.ts"], { cwd: root })
    .map((file) =>
      dirname(file)
        .split(sep)
        .filter(
          (part) =>
            part !== "." && !part.startsWith("(") && !part.startsWith("@"),
        ),
    )
    .sort((a, b) => a.filter(dynamic).length - b.filter(dynamic).length);
}

function dynamic(part: string) {
  return part.startsWith("[");
}

export default class FirstNavigationReporter implements Reporter {
  private patterns;

  constructor(options?: { appRoot?: string }) {
    this.patterns = routePatterns(
      options?.appRoot ?? new URL("../app/", import.meta.url),
    );
  }

  private seen = new Set<string>();

  private first = new WeakMap<TestStep, string>();

  onStepBegin(test: TestCase, _result: TestResult, step: TestStep) {
    if (
      step.category !== "pw:api" ||
      !/^(?:Navigate\b|page\.goto\b)/u.test(step.title)
    )
      return;
    const url = step.params?.url;
    if (typeof url !== "string" || !URL.canParse(url, "http://localhost"))
      return;
    const target = new URL(url, "http://localhost");
    if (!["http:", "https:"].includes(target.protocol)) return;
    const parts = target.pathname.split("/").filter(Boolean);
    const route = this.patterns.find(
      (pattern) =>
        (pattern.length === parts.length ||
          (pattern.at(-1)?.startsWith("[[...") &&
            parts.length >= pattern.length - 1) ||
          (pattern.at(-1)?.startsWith("[...") &&
            parts.length >= pattern.length)) &&
        pattern.every((part, i) => dynamic(part) || part === parts[i]),
    );
    if (!route) return;
    const label = `/${route.join("/")}`;
    const key = `${test.parent.project()?.name} ${label}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.first.set(step, key);
  }

  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
    const key = this.first.get(step);
    if (!key) return;
    console.log(
      `E2E first navigation ${key}: ${step.duration} ms (${step.error ? "failed" : "completed"})`,
    );
  }
}
