import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/locale-provider";
import { useImportDialog } from "@/store/import-dialog";
import { ImportDialog } from "./import-dialog";

const { error } = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error } }));
vi.mock("@/lib/studio/refresh", () => ({ refreshStudio: vi.fn() }));
vi.mock("@/app/actions/songs-from-songs", () => ({ importSong: vi.fn() }));
afterEach(() => {
  useImportDialog.getState().hide();
  vi.unstubAllGlobals();
});

function open(lang: "en" | "it") {
  useImportDialog.getState().show();
  render(
    <LocaleProvider value={lang}>
      <ImportDialog />
    </LocaleProvider>,
  );
  return screen.getByRole("dialog");
}
it("rejects undecodable bytes in the dialog before a song is offered for import", async () => {
  const dialog = open("it");
  vi.stubGlobal(
    "AudioContext",
    class {
      decodeAudioData = vi.fn().mockRejectedValue(new Error("Invalid audio"));
      close = vi.fn().mockResolvedValue(undefined);
    },
  );
  const file = new File(["plain text"], "renamed.mp3", { type: "audio/mpeg" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new Uint8Array([112, 108, 97, 105, 110]).buffer,
  });
  const input = dialog.querySelector('input[type="file"]');
  if (!input) throw new Error("Missing file picker");
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith(expect.stringContaining(file.name)),
  );
  expect(screen.queryByRole("textbox", { name: "Titolo" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Importa la canzone" }),
  ).toBeDisabled();
});
it("uses the Italian accessible name for the import dialog close button", () => {
  expect(
    open("it").querySelector('[data-slot="dialog-close"]'),
  ).toHaveAccessibleName("Chiudi");
});
