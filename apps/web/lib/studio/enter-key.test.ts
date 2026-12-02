import { readdirSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const webRoot = resolve(import.meta.dirname, "../..");
const excludedDirs = new Set([
  "node_modules",
  ".next",
  "build",
  "dist",
  "out",
  "coverage",
  "playwright-report",
  "test-results",
  "__tests__",
  "e2e",
  "test",
  "tests",
]);

function* webSources(dir = ""): Generator<string> {
  for (const entry of readdirSync(resolve(webRoot, dir), {
    withFileTypes: true,
  })) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        !excludedDirs.has(entry.name) &&
        !entry.name.startsWith(".tmp-site-")
      ) {
        yield* webSources(path);
      }
    } else if (
      entry.isFile() &&
      /\.tsx?$/u.test(path) &&
      !/\.(test|spec)\.tsx?$/u.test(path)
    ) {
      yield path;
    }
  }
}

function isRawEnter(field: ts.Expression, value: ts.Expression): boolean {
  const name = ts.isPropertyAccessExpression(field) ? field.name : field;
  if (!ts.isIdentifier(name)) return false;
  if (name.text === "key" || name.text === "code") {
    return (
      ts.isStringLiteralLike(value) &&
      (value.text === "Enter" || value.text === "NumpadEnter")
    );
  }
  return (
    (name.text === "keyCode" || name.text === "which") &&
    ts.isNumericLiteral(value) &&
    value.text === "13"
  );
}

const comparisons = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

function rawEnterLines(path: string, source: string): number[] {
  const lines: number[] = [];
  if (!/["'`](?:Numpad)?Enter["'`]|\b(?:keyCode|which)\b/u.test(source))
    return lines;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  function visit(node: ts.Node) {
    if (
      ts.isBinaryExpression(node) &&
      comparisons.has(node.operatorToken.kind) &&
      (isRawEnter(node.left, node.right) || isRawEnter(node.right, node.left))
    ) {
      lines.push(
        file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      );
    }
    if (ts.isSwitchStatement(node)) {
      for (const clause of node.caseBlock.clauses) {
        if (
          ts.isCaseClause(clause) &&
          isRawEnter(node.expression, clause.expression)
        ) {
          lines.push(
            file.getLineAndCharacterOfPosition(clause.getStart(file)).line + 1,
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return lines;
}

it.each([
  'e.key === "Enter"',
  '"Enter" == event.key',
  'code !== "Enter"',
  'event.code === "NumpadEnter"',
  "e.keyCode === 13",
  'switch (e.key) { case "Enter": break; }',
  'const { key } = e; if (key === "Enter") submit();',
])("detects raw Enter handling in %s", (source) => {
  expect(rawEnterLines("handler.ts", source)).toEqual([1]);
});

it("ignores display text, other key codes, and unrelated switch cases", () => {
  const source = `
    const label = "Enter";
    if (event.keyCode === 229) return;
    switch (event.key) { case "Escape": cancel(); }
  `;
  expect(rawEnterLines("field.ts", source)).toEqual([]);
});

it("routes web Enter actions through consumeSubmitEnter", () => {
  const violations: string[] = [];
  for (const path of webSources()) {
    // The IME guard itself must identify Enter.
    if (path === "lib/studio/enter-key.ts") continue;
    const source = readFileSync(resolve(webRoot, path), "utf8");
    for (const line of rawEnterLines(path, source))
      violations.push(`${path}:${line}`);
  }
  expect(violations).toEqual([]);
});
