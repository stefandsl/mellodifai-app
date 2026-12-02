import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "yaml";

it("prepares and restores native artifacts with the same computed key", () => {
  const action = parse(
    readFileSync(
      new URL(
        "../../.github/actions/setup-native-env/action.yml",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const steps = action.runs.steps as {
    id?: string;
    uses?: string;
    with?: { key?: string };
  }[];
  // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions expression syntax.
  const output = "${{ steps.native-built-key.outputs.key }}";
  expect(steps.find((step) => step.id === "native-built-key")).toMatchObject({
    env: { NATIVE_BUILD_KEY: expect.stringContaining("hashFiles(") },
    run: '"key=$env:NATIVE_BUILD_KEY" >> $env:GITHUB_OUTPUT',
  });
  for (const [id, uses] of [
    ["native-built-prepare", "actions/cache@v4"],
    ["native-built-restore", "actions/cache/restore@v4"],
  ]) {
    expect(steps.find((step) => step.id === id)).toMatchObject({
      uses,
      with: { key: output },
    });
  }
});
