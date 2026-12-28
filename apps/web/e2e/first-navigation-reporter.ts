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
const patterns = globSync(["**/page.tsx", "**/route.ts"], {
  cwd: new URL("../app/", import.meta.url),
})
  .map((file) =>
    dirname(file)
      .split(sep)
      .filter((part) => part !== "." && !part.startsWith("(")),
  )
  .sort((a, b) => a.filter(dynamic).length - b.filter(dynamic).length);

function dynamic(part: string) {
  return part.startsWith("[");
}

export default class FirstNavigationReporter implements Reporter {
  private seen = new Set<string>();

  onStepEnd(test: TestCase, _result: TestResult, step: TestStep) {
    if (
      step.category !== "pw:api" ||
      !/^(?:Navigate\b|page\.goto\b)/u.test(step.title)
    )
      return;
    const url = step.params?.url;
    if (typeof url !== "string" || !URL.canParse(url, "http://localhost"))
      return;
    const parts = new URL(url, "http://localhost").pathname
      .split("/")
      .filter(Boolean);
    const route = patterns.find(
      (pattern) =>
        pattern.length === parts.length &&
        pattern.every((part, i) => dynamic(part) || part === parts[i]),
    );
    if (!route) return;
    const label = `/${route.join("/")}`;
    const key = `${test.parent.project()?.name} ${label}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    console.log(
      `E2E first navigation ${key}: ${step.duration} ms (${step.error ? "failed" : "completed"})`,
    );
  }
}
