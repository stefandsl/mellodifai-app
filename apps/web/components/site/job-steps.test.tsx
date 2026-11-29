import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import fixtures from "@/lib/site/editor-fixtures.json";
import { JobSteps } from "./job-steps";

it("renders each recorded state independently of its step name", () => {
  const steps = fixtures["group-chat-ballad"].steps;
  render(
    <JobSteps
      lang="en"
      steps={{
        ...steps,
        transcribe: { state: "completed", ms: 32 },
        align: { state: "skipped", ms: 0 },
      }}
    />,
  );
  const [transcribe, align] = screen.getAllByRole("listitem");
  expect(within(transcribe).getByText("Completed")).toBeVisible();
  expect(within(transcribe).getByText("32 ms")).toBeVisible();
  expect(within(align).getByText(/Skipped/u)).toBeVisible();
});
