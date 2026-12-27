import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/locale-provider";
import { TimelineEditor } from "./timeline-editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/actions/timeline", () => ({
  updateTimeline: vi.fn(),
  exportTimeline: vi.fn(),
}));
vi.mock("./edit-tab", () => ({ EditVersion: () => null }));
it("restores undo after a direct reload without waiting for another metadata event", () => {
  render(
    <LocaleProvider value="it">
      <TimelineEditor
        version="version"
        clip={{ title: "Song", art: "" }}
        initial={{
          source: "render",
          revision: 2,
          history: {
            duration: 2000,
            operations: [
              { type: "split", index: 0, at: 1000 },
              { type: "delete", index: 1 },
            ],
            cursor: 2,
          },
          timing: null,
        }}
      />
    </LocaleProvider>,
  );
  expect(
    screen.getByRole("button", { name: "Annulla modifica" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Ripeti modifica" }),
  ).toBeDisabled();
  expect(screen.getByRole("slider", { name: "Posizione" })).toHaveAttribute(
    "max",
    "1000",
  );
});
