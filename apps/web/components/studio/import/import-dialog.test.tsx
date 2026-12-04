import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { importSong } from "@/app/actions/songs-from-songs";
import { LocaleProvider } from "@/components/locale-provider";
import {
  NO_WORKER,
  WorkerStateProvider,
} from "@/components/studio/worker-state";
import { useCreateForm } from "@/store/create-form";
import { useImportDialog } from "@/store/import-dialog";
import { AudioCard } from "../create/audio-card";
import { ImportDialog } from "./import-dialog";

const { error } = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error, success: vi.fn() } }));
vi.mock("@/lib/studio/refresh", () => ({ refreshStudio: vi.fn() }));
vi.mock("@/app/actions/songs-from-songs", () => ({ importSong: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/studio/audio-files", async (original) => ({
  ...(await original<typeof import("@/lib/studio/audio-files")>()),
  uploadAudio: async () => "uploads/recording.mp3",
}));
it("records a file picked on the PC as uploaded audio", async () => {
  vi.mocked(importSong).mockResolvedValueOnce({ ok: true, id: "song" });
  const input = open("it").querySelector("input[type=file]");
  if (!input) throw new Error("Missing file picker");
  const file = new File([""], "recording.mp3", { type: "audio/mpeg" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => Uint8Array.of(255, 241, 80, 128).buffer,
  });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByDisplayValue("recording");
  fireEvent.click(screen.getByRole("button", { name: "Importa la canzone" }));
  await waitFor(() => expect(importSong).toHaveBeenCalled());
  expect(importSong).toHaveBeenCalledWith(
    expect.objectContaining({
      source: expect.objectContaining({ kind: "upload" }),
    }),
  );
});
it("keeps the source of a fetched Suno share link", async () => {
  vi.mocked(importSong).mockClear();
  const url = "https://suno.com/s/sample";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        path: "uploads/shared.mp3",
        title: "Shared song",
        author: "Singer",
        url,
      }),
    ),
  );
  vi.mocked(importSong).mockResolvedValueOnce({ ok: true, id: "song" });
  open("it");
  fireEvent.change(screen.getByLabelText("Link di condivisione di Suno"), {
    target: { value: url },
  });
  fireEvent.click(screen.getByRole("button", { name: "Recupera" }));
  await screen.findByDisplayValue("Shared song");
  fireEvent.click(screen.getByRole("button", { name: "Importa la canzone" }));
  await waitFor(() => expect(importSong).toHaveBeenCalled());
  expect(vi.mocked(importSong).mock.lastCall?.[0]).toMatchObject({
    source: {
      kind: "suno",
      url,
      author: "Singer",
    },
  });
});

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

it("rejects disguised text in the Create audio card before upload", async () => {
  useCreateForm.getState().set({
    audio: null,
    open: { ...useCreateForm.getState().open, audio: true },
  });
  const { container } = render(
    <LocaleProvider value="it">
      <AudioCard engine="kie" />
    </LocaleProvider>,
  );
  const file = new File(["fake"], "fake.mp3", { type: "audio/mpeg" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new Uint8Array([102, 97, 107, 101]).buffer,
  });
  const picker = container.querySelector("input[type=file]");
  if (!picker) throw new Error("Missing audio picker");
  fireEvent.change(picker, { target: { files: [file] } });
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith(expect.stringContaining(file.name)),
  );
  expect(useCreateForm.getState().audio).toBeNull();
});

it("blocks importing a valid recording when ffmpeg is missing", async () => {
  useImportDialog.getState().show();
  render(
    <WorkerStateProvider
      value={{ ...NO_WORKER, isDesktop: true, missingMedia: ["ffmpeg"] }}
    >
      <ImportDialog />
    </WorkerStateProvider>,
  );
  const input = screen.getByRole("dialog").querySelector("input[type=file]")!;
  const file = new File([""], "valid.mp3", { type: "audio/mpeg" });
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => Uint8Array.of(255, 241, 80, 128).buffer,
  });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByDisplayValue("valid");
  expect(
    screen.getByText(/Mancano alcuni componenti multimediali/u),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Importa la canzone" }),
  ).toBeDisabled();
});
