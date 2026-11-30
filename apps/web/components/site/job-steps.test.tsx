import { render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { expect, expectTypeOf, it } from "vitest";
import { JobSteps } from "./job-steps";

type Steps = ComponentProps<typeof JobSteps>["steps"];

it("accepts only recorded terminal states", () => {
  expectTypeOf<Steps[keyof Steps]["state"]>().toEqualTypeOf<
    "completed" | "skipped"
  >();
});

const completed = {
  transcribe: { state: "completed", ms: 32 },
  align: { state: "completed", ms: 7 },
  rewrite: { state: "completed", ms: 12 },
  sing: { state: "completed", ms: 60 },
  mix: { state: "completed", ms: 40 },
} satisfies Steps;

const labels = {
  transcribe: "Transcribe",
  align: "Align words",
  rewrite: "Rewrite",
  sing: "Synthesize voice",
  mix: "Mix",
} satisfies Record<keyof Steps, string>;

it.each(Object.keys(completed) as (keyof Steps)[])(
  "shows only %s as skipped when the other steps completed",
  (skipped) => {
    const steps: Steps = {
      ...completed,
      [skipped]: { state: "skipped", ms: 0 },
    };
    render(<JobSteps lang="en" steps={steps} />);
    for (const key of Object.keys(labels) as (keyof Steps)[]) {
      const row = screen.getByText(labels[key]).closest("li");
      if (!row) throw new Error(`Missing list item for ${key}`);
      expect(
        within(row).getByText(
          key === skipped ? "Skipped (lyrics supplied)" : "Completed",
        ),
      ).toBeVisible();
      expect(within(row).getByText(`${steps[key].ms} ms`)).toBeVisible();
    }
  },
);
