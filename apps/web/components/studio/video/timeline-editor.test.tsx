import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/locale-provider";
import { TimelineEditor } from "./timeline-editor";
import { TimelineEffects } from "./timeline-effects";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/actions/timeline", () => ({
  updateTimeline: vi.fn(),
  exportTimeline: vi.fn(),
}));
const mocks = vi.hoisted(() => ({
  read: vi.fn(async () => ({ status: "running", progress: 0.42 })),
  cancel: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/app/actions/video-edits", () => ({
  readVideoEdit: mocks.read,
  cancelVideoEdit: mocks.cancel,
}));
it("restores undo after a direct reload without waiting for another metadata event", async () => {
  render(
    <LocaleProvider value="it">
      <TimelineEditor
        version="version"
        clip={{ title: "Song", art: "" }}
        initial={{
          source: "render",
          duration: 2000,
          fingerprint: "test",
          changed: true,
          job: "latest",
          revision: 2,
          history: {
            duration: 2000,
            operations: [
              { type: "split", index: 0, at: 1000 },
              { type: "delete", index: 1 },
            ],
            cursor: 2,
          },
          timing: {
            source: "timing",
            lines: [{ text: "Prima", start: 0, end: 1 }],
          },
        }}
      />
    </LocaleProvider>,
  );
  expect(
    screen.getByText(
      "Il video sorgente è cambiato. Inizia un nuovo montaggio.",
    ),
  ).toBeInTheDocument();
  for (const [value, label] of [
    ["reels", "Instagram Reels"],
    ["shorts", "YouTube Shorts"],
    ["tiktok", "TikTok"],
  ] as const) {
    expect(
      screen
        .getByLabelText("Piattaforma")
        .querySelector(`option[value="${value}"]`),
    ).toHaveTextContent(label);
  }
  expect(mocks.read).toHaveBeenCalledWith("latest");
  expect(await screen.findByText(/42%/u)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Annulla" }));
  await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith("latest"));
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

it("appends an end card of the chosen duration and applies framing to the selected source clip", () => {
  const apply = vi.fn(async () => {});
  render(
    <LocaleProvider value="en">
      <TimelineEffects
        segment={{ start: 1000, end: 3000 }}
        disabled={false}
        apply={apply}
      />
    </LocaleProvider>,
  );
  const effect = screen.getByRole("combobox", { name: "Effect" });
  fireEvent.change(effect, { target: { value: "end-card" } });
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Singer" },
  });
  fireEvent.change(screen.getByLabelText("Duration (s)"), {
    target: { value: "2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(apply).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: "preset",
      preset: "end-card",
      name: "Singer",
      from_sec: 3,
      to_sec: 5,
    }),
  );
  fireEvent.change(effect, { target: { value: "pull-back" } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(apply).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: "preset",
      preset: "pull-back",
      from_sec: 1,
      to_sec: 3,
    }),
  );
});

it("displays Italian labels while preserving the underlying effect option values", () => {
  render(
    <LocaleProvider value="it">
      <TimelineEffects
        segment={{ start: 0, end: 3000 }}
        disabled={false}
        apply={vi.fn()}
      />
    </LocaleProvider>,
  );
  const effect = screen.getByRole("combobox", { name: "Effetto" });
  for (const code of ["end-card", "loudness", "reframe", "target"]) {
    fireEvent.change(effect, { target: { value: code } });
    for (const option of screen.getAllByRole<HTMLOptionElement>("option")) {
      expect(option.textContent?.trim()).toBeTruthy();
      expect(option.textContent).not.toBe(option.value);
    }
    if (code === "end-card")
      expect(screen.getByLabelText("Nome utente")).toBeInTheDocument();
    if (code === "loudness")
      expect(
        screen.getByLabelText("Volume percepito (LUFS)"),
      ).toBeInTheDocument();
    if (code === "reframe")
      expect(
        screen.getByRole("option", { name: "Orizzontale (16:9)" }),
      ).toBeInTheDocument();
    if (code === "target")
      expect(
        screen.getByRole("option", { name: "YouTube Shorts" }),
      ).toBeInTheDocument();
  }
});
