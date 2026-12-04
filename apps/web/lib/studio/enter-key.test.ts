import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { posix, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const webRoot = resolve(import.meta.dirname, "../..");
const excludedRoots = new Set([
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

function skipDirectory(path: string) {
  return excludedRoots.has(path) || /^\.tmp-site-[^/]*$/u.test(path);
}

function* webSources(dir = ""): Generator<string> {
  for (const entry of readdirSync(resolve(webRoot, dir), {
    withFileTypes: true,
  })) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!skipDirectory(path)) yield* webSources(path);
    } else if (
      entry.isFile() &&
      /\.tsx?$/u.test(path) &&
      !/\.(test|spec)\.tsx?$/u.test(path)
    ) {
      yield path;
    }
  }
}

function unwrap(expr: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(expr) ||
    ts.isAssertionExpression(expr) ||
    ts.isNonNullExpression(expr) ||
    ts.isSatisfiesExpression(expr)
  ) {
    expr = expr.expression;
  }
  return expr;
}

function isEnterCode(field: ts.Expression, value: ts.Expression) {
  const number = unwrap(value);
  if (!ts.isNumericLiteral(number) || Number(number.text) !== 13) return false;
  const access = unwrap(field);
  let name: string;
  if (ts.isElementAccessExpression(access)) {
    const index = unwrap(access.argumentExpression);
    if (!ts.isStringLiteralLike(index)) return false;
    name = index.text;
  } else if (ts.isPropertyAccessExpression(access) || ts.isIdentifier(access)) {
    name = ts.isIdentifier(access) ? access.text : access.name.text;
  } else return false;
  return name === "keyCode" || name === "which" || name === "charCode";
}

const comparisons = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
]);

function isPropertyIdentifier(node: ts.Identifier, parent: ts.Node) {
  if (ts.isBindingElement(parent))
    return (
      (parent.propertyName ?? parent.name) === node &&
      ts.isObjectBindingPattern(parent.parent)
    );
  if (ts.isQualifiedName(parent)) return parent.right === node;
  return (
    (ts.isPropertyAccessExpression(parent) ||
      ts.isObjectLiteralElementLike(parent) ||
      ts.isClassElement(parent) ||
      ts.isTypeElement(parent) ||
      ts.isEnumMember(parent) ||
      ts.isJsxAttribute(parent)) &&
    parent.name === node
  );
}

function rawEnterLines(path: string, source: string): number[] {
  // A backslash can encode any character in a literal or identifier. Filter
  // on the field name alone for numeric checks so every spelling of 13 survives.
  if (!/Enter|keyCode|which|charCode|\\/iu.test(source)) return [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const lines = new Set<number>();
  function visit(node: ts.Node) {
    if (
      ((ts.isStringLiteralLike(node) || ts.isIdentifier(node)) &&
        /^(?:numpad)?enter$/iu.test(node.text) &&
        (!ts.isIdentifier(node) || isPropertyIdentifier(node, node.parent))) ||
      (ts.isBinaryExpression(node) &&
        comparisons.has(node.operatorToken.kind) &&
        (isEnterCode(node.left, node.right) ||
          isEnterCode(node.right, node.left))) ||
      (ts.isCaseClause(node) &&
        ts.isSwitchStatement(node.parent.parent) &&
        isEnterCode(node.parent.parent.expression, node.expression))
    ) {
      lines.add(
        file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return [...lines];
}

it.each([
  'e.key.toLowerCase() === "enter"',
  "<Menu Enter />",
  "const {Enter} = keys",
  'e.key === "Enter"',
  '"Enter" == event.key',
  'code !== "Enter"',
  'event.code === "NumpadEnter"',
  '["Enter", " "].includes(e.key)',
  'const {key:k} = e; if (k === "Enter") go()',
  'const k=e.key; k === "Enter"',
  'e["key"] === "Enter"',
  '(e.key as string) === "Enter"',
  'const ENTER = "Enter"; e.key === ENTER',
  'switch(pressed) {case "Enter": break}',
  "const action = {Enter: fn}",
  "KEYS.Enter",
  "class Keys { Enter() {} }",
  "class Keys { Enter = 1 }",
  "interface Keys { NumpadEnter: string }",
  "enum Keys { Enter }",
  "type Key = Keys.Enter",
  "const Enter = 1; const keys = {Enter}",
  "KEYS?.NumpadEnter",
  '({ ["NumpadEnter"]: fn })',
  "const {Enter: fn} = keys",
  'const label = "Enter"',
  "event.code === `NumpadEnter`",
  '"\\x45nter"',
  "`\\u0045nter`",
  "obj.\\u0045nter",
  "e.keyCode === 13",
  "13 != which",
  "event.charCode == 0xd",
  '13 !== (event?.["which"]! as number)',
  "((event.keyCode) satisfies number) >= (0b1101)",
  "(<number>e.which) <= 1.3e1",
  "e[`charCode`] < 13",
  "0o15 > e.keyCode",
  "switch (e.which) { case 13: break; }",
  "event.\\u006beyCode === 0xd",
])("detects raw Enter handling in %s", (source) => {
  expect(
    rawEnterLines(
      source.startsWith("<Menu") ? "handler.tsx" : "handler.ts",
      source,
    ),
  ).toEqual([1]);
});

it.each([
  'e.keyCode === "13"',
  '// "Enter"',
  'const text = "Press Enter"',
  "const Enter = 1; log(Enter)",
  "keys.Entering",
  "event.keyCode === 229",
  "event.which + 13",
  "event.key === 13",
  "event[other] === 13",
  "13 === e[which]",
  "switch(e.which) {case 12: break}",
  "switch(other) {case 13: break}",
  "const { other: Enter } = keys",
  "const [Enter] = items",
  `const s = \`Enter\${suffix}\``,
])("allows %s", (source) => {
  expect(rawEnterLines("handler.ts", source)).toEqual([]);
});

it.each([
  ["node_modules", true],
  [".next", true],
  ["out", true],
  ["coverage", true],
  ["playwright-report", true],
  ["test-results", true],
  ["__tests__", true],
  ["tests", true],
  ["dist", true],
  ["test", true],
  ["e2e", true],
  ["build", true],
  [".tmp-site-probe", true],
  ["components/test", false],
  ["app/build", false],
  ["app/e2e", false],
  ["app/.tmp-site-probe", false],
])("handles directory %s", (path, skipped) => {
  expect(skipDirectory(path)).toBe(skipped);
});

it("routes web Enter actions through consumeSubmitEnter", async () => {
  const paths = [...webSources()].filter(
    (path) => path !== "lib/studio/enter-key.ts",
  );
  const violations = await Promise.all(
    paths.map(async (path) => {
      const source = await readFile(resolve(webRoot, path), "utf8");
      return rawEnterLines(path, source).map((line) => `${path}:${line}`);
    }),
  );
  expect(violations.flat()).toEqual([]);
});
