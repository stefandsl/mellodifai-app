import {
  CLASSICO_COLORS,
  COLOR_PRESETS,
  defaultVisualizerParams,
  effectOf,
  normalizeVisualizerParams,
  VISUALIZER_PRESETS,
} from "@mellodifai/shared";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/locale-provider";
import {
  NO_WORKER,
  WorkerStateProvider,
} from "@/components/studio/worker-state";
import type { Clip, VisualizerVideo } from "@/lib/studio/clips";
import { useCreateForm } from "@/store/create-form";
import { useDetailsClips, useKnownClips } from "@/store/details";
import { usePlayer } from "@/store/player";
import {
  lookFor,
  MAX_SETTLED_JOBS,
  useVideoStudio,
} from "@/store/video-studio";
import { VideoStudio } from "./video-studio";

const mock = vi.hoisted(() => ({
  requestVisualizer: vi.fn(async (_input: unknown) => ({
    ok: true as boolean,
    id: "job-1",
  })),
  upload: vi.fn(
    async (_file: File) =>
      "/media/uploads/u1/11111111-2222-4333-8444-555555555555.png",
  ),
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
const edits = vi.hoisted(() => ({
  requestVideoEdit: vi.fn(),
  listVideoEdits: vi.fn(),
  readVideoEdit: vi.fn(),
  cancelVideoEdit: vi.fn(),
}));
vi.mock("@/app/actions/video-edits", () => edits);
vi.mock("@/app/actions/visualizer", () => ({
  requestVisualizer: mock.requestVisualizer,
  keepAudioWithVisualizer: vi.fn(),
}));
vi.mock("@/lib/studio/visualizer/upload", async (load) => ({
  ...(await load<typeof import("@/lib/studio/visualizer/upload")>()),
  uploadStudioFile: mock.upload,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mock.refresh, push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: mock.toast }));

const clip = {
  id: "v1",
  title: "Solo un caffè",
  lang: "it",
  model: "V6",
  settings: {},
  status: "audio_ready",
  trashedAt: null,
  chosenTakeId: "t1",
  audioUrl: "/media/previews/t1.mp3",
  videoUrl: null,
  href: "/projects/p1?lang=it",
  art: "red",
  reaction: "none",
  coverUrl: "/media/previews/cover.jpg",
  takes: [
    { id: "t1", number: 1, audioUrl: "/media/previews/t1.mp3", scores: null },
  ],
  visualizers: [],
} as unknown as Clip;

const params = () => useVideoStudio.getState().params;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => null,
  });
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: vi.fn(async () => {}),
  });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn(async () => []) },
  });
  useVideoStudio.setState({
    open: false,
    clip: null,
    setup: false,
    tab: "preset",
    params: defaultVisualizerParams(),
    watched: [],
    settled: {},
  });
  useKnownClips.setState({ known: {} });
  usePlayer.setState({ queue: [], index: -1, playing: false });
});
afterEach(() => vi.unstubAllGlobals());

function FeedHarness({ clips }: { clips: Clip[] }) {
  useDetailsClips(clips);
  return <VideoStudio />;
}

function studio(
  target: Clip | null = clip,
  missingMedia: string[] = [],
  remote = false,
) {
  render(
    <LocaleProvider value="it">
      <WorkerStateProvider
        value={{
          ...NO_WORKER,
          isDesktop: missingMedia.length > 0,
          missingMedia,
        }}
      >
        <VideoStudio remote={remote} />
      </WorkerStateProvider>
    </LocaleProvider>,
  );
  act(() => {
    if (target) useVideoStudio.getState().openFor(target);
    else useVideoStudio.getState().openSetup();
  });
  return screen.getByTestId("video-studio");
}

describe("Video Studio", () => {
  it("opens for a song with tabs, the live preview, play and the render button", () => {
    const dialog = studio();
    expect(within(dialog).getByText("Video Studio")).toBeInTheDocument();
    expect(within(dialog).getByText(/Solo un caffè/u)).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Preset", "Stile", "Testo", "Effetti"]);
    expect(within(dialog).getByTestId("visualizer-preview")).toHaveAttribute(
      "data-preset",
      "circle",
    );
    expect(
      within(dialog).getByRole("button", { name: "Riproduci la canzone" }),
    ).toBeEnabled();
    expect(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    ).toBeEnabled();
  });

  it("switches the preview's preset at once, and Classico brings the channel colours", async () => {
    const dialog = studio();
    await userEvent.click(
      within(dialog).getByRole("radio", { name: /Specchio/u }),
    );
    expect(params().preset).toBe("mirror");
    expect(within(dialog).getByTestId("visualizer-preview")).toHaveAttribute(
      "data-preset",
      "mirror",
    );
    await userEvent.click(
      within(dialog).getByRole("radio", { name: /MellodifAI Classico/u }),
    );
    expect(params().preset).toBe("classico");
    expect(params().colors).toEqual(CLASSICO_COLORS);
  });

  it("lists every preset, the catalogue looks with their Italian names", async () => {
    const dialog = studio();
    const group = within(dialog).getByRole("radiogroup", { name: "Preset" });
    expect(within(group).getAllByRole("radio")).toHaveLength(
      VISUALIZER_PRESETS.length,
    );
    for (const name of [
      "Punti",
      "Burst",
      "Corona",
      "Anello a Filo",
      "Lente",
      "Pillole",
      "Bordi Pixel",
      "Cornice Cover",
      "Scheda Player",
      "Contorni",
      "Synthwave",
      "Editoriale",
      "Particelle a Forme",
    ])
      expect(
        within(group).getByRole("radio", { name: new RegExp(`^${name}`, "u") }),
      ).toBeInTheDocument();
    await userEvent.click(
      within(group).getByRole("radio", { name: /^Scheda Player/u }),
    );
    expect(params().preset).toBe("playercard");
    expect(within(dialog).getByTestId("visualizer-preview")).toHaveAttribute(
      "data-preset",
      "playercard",
    );
  });

  it("shows a look's options only for the looks that have them", async () => {
    const dialog = studio();
    expect(within(dialog).queryByText("Opzioni del preset")).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("radio", { name: /^Corona/u }),
    );
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Spillo" }),
    );
    expect(params().look.teeth).toBe("pin");
    await userEvent.click(
      within(dialog).getByRole("switch", { name: /Simmetrica/u }),
    );
    expect(params().look.mirrored).toBe(false);
    await userEvent.click(
      within(dialog).getByRole("radio", { name: /^Particelle a Forme/u }),
    );
    await userEvent.click(within(dialog).getByRole("radio", { name: "Cuore" }));
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Ad anello" }),
    );
    expect(params().look).toMatchObject({ shape: "heart", flow: "radial" });
    await userEvent.click(
      within(dialog).getByRole("radio", { name: /^Contorni/u }),
    );
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Creste" }),
    );
    expect(params().look.contour).toBe("ridges");
  });

  it("turns the rotating badges on over any preset, with their own text", async () => {
    const dialog = studio();
    expect(
      within(dialog).queryByRole("textbox", { name: "Testo dei badge" }),
    ).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("switch", { name: /Badge Rotanti/u }),
    );
    expect(params().badges.enabled).toBe(true);
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "Testo dei badge" }),
      "Nuovo singolo",
    );
    expect(params().badges.text).toBe("Nuovo singolo");
    expect(params().preset).toBe("circle");
  });

  it("asks for artist and album on the looks that show them", async () => {
    const dialog = studio();
    useVideoStudio.getState().update((p) => ({ ...p, preset: "playercard" }));
    await userEvent.click(within(dialog).getByRole("tab", { name: "Testo" }));
    expect(within(dialog).getByText("Artista e album")).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox", { name: "Sito" })).toBeNull();
    expect(
      within(dialog).queryByRole("switch", { name: /Schede/u }),
    ).toBeNull();
    const album = within(dialog).getByRole("textbox", { name: "Album" });
    await userEvent.type(album, "Lampioni");
    expect(params().classico.album).toBe("Lampioni");
  });

  it("switches between 16:9 and full-frame 9:16", async () => {
    const dialog = studio();
    await userEvent.click(within(dialog).getByRole("radio", { name: /9:16/u }));
    expect(params().aspect).toBe("9:16");
    expect(within(dialog).getByTestId("visualizer-preview")).toHaveAttribute(
      "data-aspect",
      "9:16",
    );
  });

  it("starts at 1080p and saves the selected 4K quality", async () => {
    const dialog = studio();
    expect(params().quality).toBe("1080p");
    await userEvent.click(within(dialog).getByRole("radio", { name: "4K" }));
    expect(params().quality).toBe("4K");
  });

  it("plays the song through the shared player", async () => {
    const dialog = studio();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Riproduci la canzone" }),
    );
    const player = usePlayer.getState();
    expect(player.queue[player.index]?.id).toBe("v1");
    expect(player.playing).toBe(true);
    expect(
      within(dialog).getByRole("button", { name: "Metti in pausa" }),
    ).toBeInTheDocument();
  });

  it("styles the background, colours, particles and centre image", async () => {
    const dialog = studio();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Stile" }));
    const seed = params().background.seed;
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Un'altra immagine/u }),
    );
    expect(params().background.seed).not.toBe(seed);
    // Clicking Casuale again re-rolls too.
    const next = params().background.seed;
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Casuale" }),
    );
    expect(params().background.seed).not.toBe(next);
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Immagine" }),
    );
    expect(params().background.mode).toBe("image");
    expect(within(dialog).getByText(/fino a 10 MB/u)).toBeInTheDocument();
    const dimming = within(dialog).getByRole("slider", { name: "Oscuramento" });
    expect(dimming).toHaveValue("60");
    // Ten swatches; picking one recolours.
    const swatches = within(
      within(dialog).getByRole("radiogroup", { name: "Colori predefiniti" }),
    ).getAllByRole("radio");
    expect(swatches).toHaveLength(10);
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Oceano" }),
    );
    const ocean = COLOR_PRESETS.find((c) => c.id === "ocean");
    expect(params().colors).toEqual({
      primary: ocean?.primary,
      secondary: ocean?.secondary,
    });
    const hex = within(dialog).getByRole("textbox", { name: "Primario hex" });
    await userEvent.clear(hex);
    await userEvent.type(hex, "#123ABC");
    expect(params().colors.primary).toBe("#123abc");
    expect(
      within(dialog).getByRole("slider", { name: "Particelle" }),
    ).toHaveValue("30");
    // The cover fit: the square crop by default, the whole picture on request; it goes away
    // with no centre image and comes back as it was.
    expect(
      within(dialog).getByRole("radio", { name: "Ritaglio quadrato" }),
    ).toBeChecked();
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Intera, sfondo sfocato" }),
    );
    expect(params().centerImage.fit).toBe("contain");
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Nessuna" }),
    );
    expect(params().centerImage.mode).toBe("none");
    expect(params().centerImage.fit).toBe("contain");
    expect(
      within(dialog).queryByRole("radio", { name: "Ritaglio quadrato" }),
    ).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Ripristina/u }),
    );
    expect(params().centerImage).toEqual({
      mode: "cover",
      assetUrl: null,
      fit: "contain",
    });
  });

  it("adds up to two logos, moves, resizes, fades and removes them", async () => {
    const dialog = studio();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Stile" }));
    expect(params().logos).toEqual([]);
    expect(within(dialog).getByText(/Fino a 2 loghi/u)).toBeInTheDocument();
    const input = () =>
      within(dialog).getByTestId("upload-logo") as HTMLInputElement;
    expect(input().accept).toBe("image/jpeg,image/png,image/webp");
    await userEvent.upload(
      input(),
      new File(["x"], "logo.png", { type: "image/png" }),
    );
    const url = "/media/uploads/u1/11111111-2222-4333-8444-555555555555.png";
    await waitFor(() =>
      expect(params().logos).toEqual([
        { assetUrl: url, position: "top-right", size: 12, opacity: 100 },
      ]),
    );
    const first = within(dialog).getByRole("group", { name: "Logo 1" });
    expect(within(first).getByRole("img", { name: "Logo 1" })).toHaveAttribute(
      "src",
      url,
    );
    await userEvent.click(
      within(first).getByRole("radio", { name: "In basso a sinistra" }),
    );
    expect(params().logos[0]?.position).toBe("bottom-left");
    const size = within(first).getByRole("slider", { name: "Dimensione" });
    expect(size).toHaveAttribute("min", "4");
    expect(size).toHaveAttribute("max", "30");
    fireEvent.change(size, { target: { value: "24" } });
    expect(params().logos[0]?.size).toBe(24);
    fireEvent.change(within(first).getByRole("slider", { name: "Opacità" }), {
      target: { value: "55" },
    });
    expect(params().logos[0]?.opacity).toBe(55);
    // A second logo takes the first free corner; then the button goes.
    await userEvent.upload(
      input(),
      new File(["x"], "logo2.png", { type: "image/png" }),
    );
    await waitFor(() => expect(params().logos).toHaveLength(2));
    expect(params().logos[1]?.position).toBe("top-right");
    expect(within(dialog).queryByTestId("upload-logo")).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: /Aggiungi logo/u }),
    ).toBeNull();
    // In 9:16 a bottom corner says where it goes.
    useVideoStudio.getState().update((p) => ({ ...p, aspect: "9:16" }));
    expect(
      await within(dialog).findByText(/salgono in alto/u),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Togli il logo 1" }),
    );
    expect(params().logos.map((l) => l.position)).toEqual(["top-right"]);
    expect(within(dialog).getByTestId("upload-logo")).toBeInTheDocument();
  });

  it("uploads a background picture, and refuses files over the limit or of another type", async () => {
    const dialog = studio();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Stile" }));
    await userEvent.click(
      within(dialog).getByRole("radio", { name: "Immagine" }),
    );
    const input = within(dialog).getByTestId(
      "upload-image",
    ) as HTMLInputElement;
    const big = new File(["x"], "big.png", { type: "image/png" });
    Object.defineProperty(big, "size", { value: 11 * 1024 * 1024 });
    await userEvent.upload(input, big);
    expect(mock.toast.error).toHaveBeenCalledWith("Il file supera 10 MB.");
    expect(mock.upload).not.toHaveBeenCalled();
    await userEvent.upload(
      input,
      new File(["x"], "a.png", { type: "image/png" }),
    );
    await waitFor(() =>
      expect(params().background.assetUrl).toBe(
        "/media/uploads/u1/11111111-2222-4333-8444-555555555555.png",
      ),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Togli il file" }),
    );
    expect(params().background.assetUrl).toBeNull();
    await userEvent.click(within(dialog).getByRole("radio", { name: "Video" }));
    expect(within(dialog).getByText(/fino a 100 MB/u)).toBeInTheDocument();
    const video = within(dialog).getByTestId(
      "upload-video",
    ) as HTMLInputElement;
    expect(video.accept).toBe("video/mp4,video/webm");
  });

  it("adds, edits and deletes text layers", async () => {
    const dialog = studio();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Testo" }));
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Aggiungi testo/u }),
    );
    const layer = within(dialog).getByRole("article", { name: "Livello 1" });
    await userEvent.type(
      within(layer).getByRole("textbox", { name: "Testo" }),
      "Ciao",
    );
    expect(params().textLayers[0]).toMatchObject({
      text: "Ciao",
      x: 50,
      color: "#ffffff",
    });
    expect(
      within(layer).getByRole("slider", { name: "Posizione X" }),
    ).toHaveValue("50");
    const size = within(layer).getByRole("spinbutton", { name: "Dimensione" });
    await userEvent.clear(size);
    await userEvent.type(size, "90");
    expect(params().textLayers[0]?.size).toBe(90);
    await userEvent.click(
      within(layer).getByRole("button", { name: "Elimina il livello 1" }),
    );
    expect(params().textLayers).toHaveLength(0);
  });

  it("edits the Classico lines only while Classico is chosen", async () => {
    const dialog = studio();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Testo" }));
    expect(
      within(dialog).queryByText("Testi di MellodifAI Classico"),
    ).toBeNull();
    useVideoStudio.getState().update((p) => ({ ...p, preset: "classico" }));
    const album = await within(dialog).findByRole("textbox", { name: "Album" });
    await userEvent.type(album, "Italian rap");
    expect(params().classico.album).toBe("Italian rap");
    // No gramophone colour any more: Classico draws no built-in marks.
    expect(within(dialog).queryByText("Grammofono")).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("switch", { name: /Schede/u }),
    );
    expect(params().classico.cards).toBe(false);
  });

  it("turns effects on with an Intensità slider each, stackable", async () => {
    const dialog = studio();
    await userEvent.click(within(dialog).getByRole("tab", { name: "Effetti" }));
    expect(within(dialog).getAllByRole("switch")).toHaveLength(6);
    expect(
      within(dialog).queryByRole("slider", { name: "Intensità" }),
    ).toBeNull();
    await userEvent.click(within(dialog).getByRole("switch", { name: /VHS/u }));
    await userEvent.click(
      within(dialog).getByRole("switch", { name: /Glitch/u }),
    );
    expect(effectOf(params(), "vhs").enabled).toBe(true);
    expect(effectOf(params(), "glitch").enabled).toBe(true);
    expect(
      within(dialog).getAllByRole("slider", { name: "Intensità" }),
    ).toHaveLength(2);
  });

  it("queues the render with the look on screen and shows its place in the queue", async () => {
    const dialog = studio();
    await userEvent.click(
      within(dialog).getByRole("radio", { name: /^Onda/u }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    );
    expect(mock.requestVisualizer).toHaveBeenCalledWith({
      versionId: "v1",
      params: expect.objectContaining({ preset: "waveform", aspect: "16:9" }),
    });
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: /In coda/u }),
      ).toBeDisabled(),
    );
    expect(useVideoStudio.getState().watched[0]).toMatchObject({
      jobId: "job-1",
      clipId: "v1",
      aspect: "16:9",
    });
    act(() =>
      useVideoStudio.getState().report("job-1", { status: "running", pct: 42 }),
    );
    expect(
      within(dialog).getByRole("button", { name: /Rendering 42%/u }),
    ).toBeDisabled();
    expect(mock.toast.success).toHaveBeenCalledWith(
      "Video in coda sul PC di render",
    );
  });

  it("shows the last video to download and a failed render's reason", () => {
    const done: VisualizerVideo = {
      aspect: "16:9",
      renderId: "r1",
      params: normalizeVisualizerParams({ preset: "mirror" }),
      url: "/media/previews/v.mp4",
      posterUrl: null,
      downloadUrl: "/media/previews/v.mp4?download=x.mp4",
      status: "done",
      jobId: "j1",
      error: null,
      startedAt: null,
      queuePosition: null,
    };
    const dialog = studio({ ...clip, visualizers: [done] } as Clip);
    // A re-render starts from the look of the last video.
    expect(params().preset).toBe("mirror");
    expect(
      within(dialog).getByRole("link", { name: /Ultimo video 16:9/u }),
    ).toHaveAttribute("href", done.downloadUrl);
    act(() =>
      useKnownClips.setState({
        known: {
          v1: {
            ...clip,
            visualizers: [
              { ...done, status: "failed", error: "missing_media_tool:ffmpeg" },
            ],
          } as Clip,
        },
      }),
    );
    expect(
      within(dialog).getByText(/Strumenti multimediali mancanti: ffmpeg/u),
    ).toBeVisible();
    expect(
      within(dialog).getByTitle(/Strumenti multimediali mancanti: ffmpeg/u),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    ).toBeEnabled();
  });

  it("does not re-watch a settled job while clip visualizers still show queued", () => {
    const queued: VisualizerVideo = {
      aspect: "16:9",
      renderId: "r-stale",
      params: normalizeVisualizerParams({ preset: "contours" }),
      url: null,
      posterUrl: null,
      downloadUrl: null,
      status: "queued",
      jobId: "job-stale",
      error: null,
      startedAt: null,
      queuePosition: 1,
    };
    const dialog = studio({ ...clip, visualizers: [queued] } as Clip);
    expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
      "job-stale",
    ]);
    act(() => {
      useVideoStudio.getState().unwatch("job-stale");
    });
    expect(useVideoStudio.getState().watched).toEqual([]);
    expect(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    ).toBeEnabled();
  });

  it("watches a re-queued render with the same jobId after props show done, failed or cancelled", () => {
    for (const terminal of ["done", "failed", "cancelled"] as const) {
      useVideoStudio.setState({
        open: false,
        clip: null,
        setup: false,
        tab: "preset",
        params: defaultVisualizerParams(),
        watched: [],
        settled: {},
      });
      useKnownClips.setState({ known: {} });
      const queued: VisualizerVideo = {
        aspect: "16:9",
        renderId: "r-reuse",
        params: normalizeVisualizerParams({ preset: "contours" }),
        url: null,
        posterUrl: null,
        downloadUrl: null,
        status: "queued",
        jobId: "job-reuse",
        error: null,
        startedAt: null,
        queuePosition: 1,
      };
      const { unmount } = render(
        <LocaleProvider value="it">
          <VideoStudio />
        </LocaleProvider>,
      );
      act(() => {
        useVideoStudio
          .getState()
          .openFor({ ...clip, visualizers: [queued] } as Clip);
      });
      const dialog = screen.getByTestId("video-studio");
      expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
        "job-reuse",
      ]);

      // Watcher settles the job before fresh RSC props arrive.
      act(() => {
        useVideoStudio.getState().unwatch("job-reuse");
      });
      expect(useVideoStudio.getState().watched).toEqual([]);
      expect(useVideoStudio.getState().settled["job-reuse"]).toBe(true);

      // Fresh props confirm the job reached a terminal status.
      act(() => {
        useKnownClips.setState({
          known: {
            v1: {
              ...clip,
              visualizers: [
                {
                  ...queued,
                  status: terminal as VisualizerVideo["status"],
                },
              ],
            } as Clip,
          },
        });
      });
      expect(useVideoStudio.getState().settled["job-reuse"]).toBeUndefined();
      expect(useVideoStudio.getState().watched).toEqual([]);

      // Another tab, device or agent re-queues the same job row.
      act(() => {
        useKnownClips.setState({
          known: {
            v1: {
              ...clip,
              visualizers: [{ ...queued, status: "queued" }],
            } as Clip,
          },
        });
      });
      expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
        "job-reuse",
      ]);
      expect(
        within(dialog).getByRole("button", { name: /In coda/u }),
      ).toBeDisabled();
      unmount();
    }
  });

  it("watches a re-requested job after closing the dialog while it finished", async () => {
    const dialog = studio();
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    );
    await waitFor(() =>
      expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
        "job-1",
      ]),
    );

    // Close the dialog before the render finishes so RenderControl is unmounted.
    act(() => {
      useVideoStudio.getState().close();
    });
    expect(screen.queryByTestId("video-studio")).toBeNull();

    // Job finishes in the background while the dialog is closed.
    act(() => {
      useVideoStudio.getState().unwatch("job-1", {
        requestedAt: "2026-12-02T10:00:00Z",
      });
    });
    expect(useVideoStudio.getState().watched).toEqual([]);

    // Fresh clips arrive with the terminal status while the dialog is still closed.
    const doneVideo: VisualizerVideo = {
      aspect: "16:9",
      renderId: "r-1",
      params: defaultVisualizerParams(),
      url: "/media/previews/v.mp4",
      posterUrl: null,
      downloadUrl: "/media/previews/v.mp4?download=x.mp4",
      status: "done",
      jobId: "job-1",
      error: null,
      startedAt: "2026-12-02T10:00:05Z",
      requestedAt: "2026-12-02T10:00:00Z",
      queuePosition: null,
    };
    act(() => {
      useKnownClips
        .getState()
        .sync([{ ...clip, visualizers: [doneVideo] } as Clip]);
    });
    expect(useVideoStudio.getState().settled["job-1"]).toEqual({
      requestedAt: doneVideo.requestedAt,
    });

    // Another tab or agent re-requests the same job row (reusing jobId).
    const requeued: VisualizerVideo = {
      ...doneVideo,
      status: "queued",
      startedAt: null,
      requestedAt: "2026-12-02T10:05:00Z",
      queuePosition: 1,
    };
    const requeuedClip = { ...clip, visualizers: [requeued] } as Clip;
    act(() => {
      useKnownClips.getState().sync([requeuedClip]);
    });

    // Reopen the dialog: the new request must be watched and show progress.
    act(() => {
      useVideoStudio.getState().openFor(requeuedClip);
    });
    const reopened = screen.getByTestId("video-studio");
    expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
      "job-1",
    ]);
    expect(
      within(reopened).getByRole("button", { name: /In coda/u }),
    ).toBeDisabled();
    act(() => {
      useVideoStudio.getState().report("job-1", { status: "running", pct: 64 });
    });
    expect(
      within(reopened).getByRole("button", { name: /Rendering 64%/u }),
    ).toBeDisabled();
  });

  it("watches a newer render attempt of the same job row even before terminal props arrive, without re-watching the settled attempt", async () => {
    const dialog = studio();
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    );
    await waitFor(() =>
      expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
        "job-1",
      ]),
    );
    act(() => {
      useVideoStudio.getState().close();
      useVideoStudio.getState().unwatch("job-1", {
        requestedAt: "2026-12-02T10:00:00Z",
      });
    });

    // Stale queued props from the finished attempt still must not re-watch.
    const staleQueued: VisualizerVideo = {
      aspect: "16:9",
      renderId: "r-1",
      params: defaultVisualizerParams(),
      url: null,
      posterUrl: null,
      downloadUrl: null,
      status: "queued",
      jobId: "job-1",
      error: null,
      startedAt: null,
      requestedAt: "2026-12-02T10:00:00Z",
      queuePosition: 1,
    };
    act(() => {
      useVideoStudio
        .getState()
        .openFor({ ...clip, visualizers: [staleQueued] } as Clip);
    });
    expect(useVideoStudio.getState().watched).toEqual([]);
    expect(
      within(screen.getByTestId("video-studio")).getByRole("button", {
        name: /Renderizza video \(MP4\)/u,
      }),
    ).toBeEnabled();

    // A brand new request on the same job row (new requestedAt) is watched even if
    // intermediate terminal props were never observed.
    const nextAttempt: VisualizerVideo = {
      ...staleQueued,
      requestedAt: "2026-12-02T10:05:00Z",
    };
    act(() => {
      useVideoStudio.getState().close();
      useVideoStudio
        .getState()
        .openFor({ ...clip, visualizers: [nextAttempt] } as Clip);
    });
    expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
      "job-1",
    ]);
    expect(
      within(screen.getByTestId("video-studio")).getByRole("button", {
        name: /In coda/u,
      }),
    ).toBeDisabled();
  });

  it("clears settled entries on fresh clips without reopening dialogs and bounds the settled map", () => {
    // A newer request supersedes a closed dialog's settlement, even if it already finished.
    const clips: Clip[] = [];
    for (let i = 0; i < 10; i++) {
      const jobId = `job-bg-${i}`;
      useVideoStudio.getState().unwatch(jobId, {
        requestedAt: `2026-12-02T10:00:0${i}Z`,
      });
      clips.push({
        ...clip,
        id: `v-bg-${i}`,
        visualizers: [
          {
            aspect: "16:9",
            renderId: `r-bg-${i}`,
            params: defaultVisualizerParams(),
            url: "/media/previews/v.mp4",
            posterUrl: null,
            downloadUrl: "/media/previews/v.mp4?download=x.mp4",
            status: "done",
            jobId,
            error: null,
            startedAt: null,
            requestedAt: `2026-12-02T10:01:0${i}Z`,
            queuePosition: null,
          },
        ],
      } as Clip);
    }
    expect(Object.keys(useVideoStudio.getState().settled)).toHaveLength(10);
    useKnownClips.getState().sync(clips);
    expect(useVideoStudio.getState().settled).toEqual({});

    // Even when fresh clip updates never arrive for old jobs, settled stays bounded.
    for (let i = 0; i < MAX_SETTLED_JOBS + 30; i++) {
      useVideoStudio
        .getState()
        .unwatch(`job-unseen-${i}`, { requestedAt: "2026-12-02T10:00:00Z" });
    }
    const keys = Object.keys(useVideoStudio.getState().settled);
    expect(keys.length).toBeLessThanOrEqual(MAX_SETTLED_JOBS);
    expect(keys).toContain(`job-unseen-${MAX_SETTLED_JOBS + 29}`);
    expect(keys).not.toContain("job-unseen-0");
  });

  it("does not re-watch older props or a worker retry while the dialog is open, and watches only a strictly newer request", () => {
    const runningOlder: VisualizerVideo = {
      aspect: "16:9",
      renderId: "r-retry",
      params: defaultVisualizerParams(),
      url: null,
      posterUrl: null,
      downloadUrl: null,
      status: "running",
      jobId: "job-retry",
      error: null,
      startedAt: "2026-12-02T10:00:05Z",
      requestedAt: "2026-12-02T10:00:00Z",
      queuePosition: null,
    };
    const dialog = studio({ ...clip, visualizers: [runningOlder] } as Clip);
    expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
      "job-retry",
    ]);

    // Worker retried the same request (changing startedAt on props) before or after settling.
    act(() => {
      useVideoStudio.getState().unwatch("job-retry", {
        requestedAt: "2026-12-02T10:00:00Z",
      });
    });
    act(() => {
      useKnownClips.getState().sync([
        {
          ...clip,
          visualizers: [
            {
              ...runningOlder,
              status: "running",
              requestedAt: "2026-12-02T10:00:00Z",
              startedAt: "2026-12-02T10:02:00Z",
            },
          ],
        } as Clip,
      ]);
    });
    expect(useVideoStudio.getState().watched).toEqual([]);
    expect(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    ).toBeEnabled();

    // Watcher settled an even newer request while RSC props still hold the older request.
    act(() => {
      useVideoStudio.getState().unwatch("job-retry", {
        requestedAt: "2026-12-02T10:05:00Z",
      });
    });
    act(() => {
      useKnownClips.getState().sync([
        {
          ...clip,
          visualizers: [
            {
              ...runningOlder,
              status: "queued",
              requestedAt: "2026-12-02T10:00:00Z",
              startedAt: null,
            },
          ],
        } as Clip,
      ]);
    });
    expect(useVideoStudio.getState().watched).toEqual([]);
    expect(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    ).toBeEnabled();

    // Only a strictly newer request time counts as a new attempt.
    act(() => {
      useKnownClips.getState().sync([
        {
          ...clip,
          visualizers: [
            {
              ...runningOlder,
              status: "queued",
              requestedAt: "2026-12-02T10:06:00Z",
              startedAt: null,
              queuePosition: 1,
            },
          ],
        } as Clip,
      ]);
    });
    expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
      "job-retry",
    ]);
    expect(
      within(dialog).getByRole("button", { name: /In coda/u }),
    ).toBeDisabled();
  });

  it.each([
    ["same instant", "2026-12-02T11:00:00.123456+01:00"],
    ["older terminal", "2026-12-02T10:00:00.123455Z"],
    ["missing request time", null],
  ])(
    "keeps the queued snapshot suppressed after %s props leave known clips",
    (_case, terminalTime) => {
      const requestedAt = "2026-12-02T10:00:00.123456Z";
      const queued: VisualizerVideo = {
        aspect: "16:9",
        renderId: "render",
        jobId: "job",
        status: "queued",
        params: defaultVisualizerParams(),
        url: null,
        posterUrl: null,
        downloadUrl: null,
        error: null,
        requestedAt,
        startedAt: null,
        queuePosition: 1,
      };
      studio({ ...clip, visualizers: [queued] });
      act(() => useVideoStudio.getState().unwatch("job", { requestedAt }));
      act(() =>
        useKnownClips.getState().sync([
          {
            ...clip,
            visualizers: [
              { ...queued, status: "done", requestedAt: terminalTime },
            ],
          },
        ]),
      );
      act(() => useKnownClips.getState().drop([clip.id]));
      expect(useVideoStudio.getState().watched).toEqual([]);

      act(() =>
        useKnownClips.getState().sync([
          {
            ...clip,
            visualizers: [
              { ...queued, requestedAt: "2026-12-02T10:00:00.123457Z" },
            ],
          },
        ]),
      );
      expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
        "job",
      ]);
    },
  );

  it("keeps the settled flag of a closed dialog across useDetailsClips cleanup when clips re-render", () => {
    const staleQueued: VisualizerVideo = {
      aspect: "16:9",
      renderId: "r-closed",
      params: defaultVisualizerParams(),
      url: null,
      posterUrl: null,
      downloadUrl: null,
      status: "queued",
      jobId: "job-closed",
      error: null,
      startedAt: null,
      requestedAt: "2026-12-02T10:00:00Z",
      queuePosition: 1,
    };
    const firstClip = { ...clip, visualizers: [staleQueued] } as Clip;

    const { rerender } = render(
      <LocaleProvider value="it">
        <FeedHarness clips={[firstClip]} />
      </LocaleProvider>,
    );

    act(() => {
      useVideoStudio.getState().openFor(firstClip);
    });
    expect(useVideoStudio.getState().watched.map((w) => w.jobId)).toEqual([
      "job-closed",
    ]);

    // Close the dialog and settle the job before fresh props arrive.
    act(() => {
      useVideoStudio.getState().close();
      useVideoStudio.getState().unwatch("job-closed", {
        requestedAt: "2026-12-02T10:00:00Z",
      });
    });
    expect(useVideoStudio.getState().settled["job-closed"]).toBeDefined();

    // Passing a new clips array triggers useDetailsClips's cleanup sync([]) before sync(next).
    const nextClip = { ...clip, visualizers: [{ ...staleQueued }] } as Clip;
    rerender(
      <LocaleProvider value="it">
        <FeedHarness clips={[nextClip]} />
      </LocaleProvider>,
    );
    expect(useVideoStudio.getState().settled["job-closed"]).toBeDefined();

    // Reopening with the still-stale clip must not re-watch the settled job.
    act(() => {
      useVideoStudio.getState().openFor(nextClip);
    });
    expect(useVideoStudio.getState().watched).toEqual([]);
    expect(
      within(screen.getByTestId("video-studio")).getByRole("button", {
        name: /Renderizza video \(MP4\)/u,
      }),
    ).toBeEnabled();
  });

  it("cannot render a song without its chosen audio", () => {
    const dialog = studio({ ...clip, status: "takes_review" } as Clip);
    expect(
      within(dialog).getByRole("button", { name: /Renderizza video \(MP4\)/u }),
    ).toBeDisabled();
  });

  it("in setup keeps the look for the next songs' visualizer", async () => {
    const dialog = studio(null);
    expect(within(dialog).getByText(/prossime canzoni/u)).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Riproduci la canzone" }),
    ).toBeDisabled();
    await userEvent.click(
      within(dialog).getByRole("button", { name: /Usa questo look/u }),
    );
    expect(useCreateForm.getState().video.mode).toBe("visualizer");
    expect(useVideoStudio.getState().open).toBe(false);
  });
});

describe("the look a song opens with", () => {
  it("is its last render of that aspect, else the last look used", () => {
    const last = { ...defaultVisualizerParams(), preset: "spectrum" as const };
    expect(lookFor(clip, last)).toBe(last);
    const own = {
      ...clip,
      visualizers: [
        {
          aspect: "16:9",
          params: { ...defaultVisualizerParams(), preset: "minimal" },
        },
      ],
    } as Clip;
    expect(lookFor(own, last).preset).toBe("minimal");
    expect(lookFor(own, { ...last, aspect: "9:16" }).preset).toBe("spectrum");
  });
});

it("blocks an otherwise renderable video without Chrome", () => {
  const dialog = studio(clip, ["chrome-headless-shell"]);
  expect(
    within(dialog).getByText(/Mancano alcuni componenti multimediali/u),
  ).toBeVisible();
  expect(
    within(dialog).getByRole("button", { name: /Renderizza video/u }),
  ).toBeDisabled();
});

describe("owner edit controls", () => {
  it("hides Edit over remote access", () => {
    const view = within(
      studio({ ...clip, videoUrl: "/media/source.mp4" }, [], true),
    );
    expect(view.queryByRole("tab", { name: "Modifica" })).toBeNull();
  });
  it("keeps an expanded export when a library refresh loses the source preview", async () => {
    edits.listVideoEdits.mockResolvedValue({
      jobs: [
        { id: "export", operation: "video_export_interchange", status: "done" },
      ],
      more: false,
    });
    edits.readVideoEdit.mockResolvedValue({
      status: "done",
      files: {
        download_path: "edit-files/export",
        interchange_path: "previews/edit.fcpxml",
        subtitle_path: "previews/edit.srt",
        warnings: [],
      },
    });
    const view = within(studio({ ...clip, videoUrl: "/media/source.mp4" }));
    fireEvent.click(view.getByRole("tab", { name: "Modifica" }));
    fireEvent.click(
      await view.findByRole("button", { name: "Mostra dettagli" }),
    );
    const source = await view.findByRole("link", {
      name: "Scarica source.mp4",
    });
    act(() => useKnownClips.getState().sync([clip]));
    expect(view.getByText(/Il video sorgente non è disponibile/)).toBeVisible();
    expect(
      view.queryByRole("button", { name: "Crea Short" }),
    ).not.toBeInTheDocument();
    expect(
      view.queryByRole("link", { name: "Montaggio video" }),
    ).not.toBeInTheDocument();
    expect(source).toBeVisible();
    expect(view.getByRole("link", { name: "SRT" })).toBeVisible();
  });
  it("explains absent timing while keeping failed and cancelled versions visible", async () => {
    edits.readVideoEdit.mockClear();
    edits.listVideoEdits
      .mockResolvedValueOnce({
        jobs: [
          { id: "a", operation: "video_short", status: "failed" },
          { id: "b", operation: "video_captions", status: "cancelled" },
        ],
        more: true,
      })
      .mockResolvedValue({ jobs: [], more: false });
    edits.readVideoEdit.mockImplementation(async (id) => ({
      status: id === "a" ? "failed" : "cancelled",
      progress: null,
      files: null,
    }));
    const view = within(studio({ ...clip, videoUrl: "/media/source.mp4" }));
    fireEvent.click(view.getByRole("tab", { name: "Modifica" }));
    expect(view.getByRole("button", { name: "Crea Short" })).toBeDisabled();
    expect(view.getByText(/Servono i tempi/)).toBeVisible();
    expect(await view.findByText(/Modifica non riuscita/)).toBeVisible();
    expect(await view.findByText("Annullato")).toBeVisible();
    expect(edits.readVideoEdit).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Versioni precedenti" }));
    expect(
      await view.findByText("Le versioni create appariranno qui."),
    ).toBeVisible();
    expect(edits.listVideoEdits).toHaveBeenLastCalledWith(clip.id, 1);
  });
  it.each([true, false])(
    "backs off after failed reads (recovers=%s)",
    async (recovers) => {
      vi.useFakeTimers();
      try {
        edits.listVideoEdits.mockResolvedValue({
          jobs: [{ id: "j", operation: "video_short", status: "queued" }],
          more: false,
        });
        edits.readVideoEdit.mockReset().mockRejectedValue(new Error("offline"));
        if (recovers)
          edits.readVideoEdit
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValue({
              status: "done",
              files: {
                download_path: "edit-files/j",
                preview_path: "previews/low.mp4",
                warnings: ["tiktokDuration"],
              },
            });
        const view = within(studio({ ...clip, videoUrl: "/media/source.mp4" }));
        await act(async () =>
          fireEvent.click(view.getByRole("tab", { name: "Modifica" })),
        );
        await act(async () =>
          fireEvent.click(
            view.getByRole("button", { name: "Mostra dettagli" }),
          ),
        );
        expect(view.getByText("Versione Short")).toBeVisible();
        expect(view.queryByRole("alert")).toBeNull();
        await act(() => vi.advanceTimersByTimeAsync(2999));
        expect(edits.readVideoEdit).toHaveBeenCalledTimes(1);
        await act(() => vi.advanceTimersByTimeAsync(1));
        if (recovers) {
          expect(
            view.getByRole("link", { name: "Scarica video" }),
          ).toHaveAttribute("href", "/media/edit-files/j?download=video.mp4");
          expect(view.getByText(/TikTok accetta/)).toBeVisible();
        } else {
          expect(view.queryByRole("alert")).toBeNull();
          await act(() => vi.advanceTimersByTimeAsync(6000));
          expect(view.getByRole("alert")).toBeVisible();
          expect(edits.readVideoEdit).toHaveBeenCalledTimes(3);
        }
      } finally {
        vi.useRealTimers();
      }
    },
  );
  it("submits the selected lines, framing and style and can cancel the running job", async () => {
    edits.listVideoEdits
      .mockResolvedValueOnce({ jobs: [], more: false })
      .mockResolvedValue({
        jobs: [{ id: "j", operation: "video_short", status: "running" }],
        more: false,
      });
    edits.readVideoEdit.mockResolvedValue({
      status: "running",
      progress: 0.85,
      files: null,
    });
    edits.requestVideoEdit.mockResolvedValue({ ok: true, id: "j" });
    edits.cancelVideoEdit.mockResolvedValue({ ok: true });
    const view = within(
      studio({
        ...clip,
        videoUrl: "/media/source.mp4",
        takes: [
          {
            ...clip.takes[0]!,
            timing: {
              source: "timing",
              lines: [
                { text: "Una", start: 0, end: 1 },
                { text: "Due", start: 1, end: 3 },
              ],
            },
          },
        ],
      }),
    );
    fireEvent.click(view.getByRole("tab", { name: "Modifica" }));
    await view.findByText("Le versioni create appariranno qui.");
    fireEvent.change(view.getByLabelText("Dalla riga"), {
      target: { value: "2" },
    });
    expect(view.getByLabelText("Sottotitoli dello Short")).toHaveValue("none");
    fireEvent.change(view.getByLabelText("Sottotitoli dello Short"), {
      target: { value: "word-box" },
    });
    expect(view.getByLabelText("Stile dei sottotitoli")).toHaveValue(
      "clean-box",
    );
    fireEvent.change(view.getByLabelText("Piattaforma"), {
      target: { value: "tiktok" },
    });
    fireEvent.click(view.getByRole("button", { name: "Crea Short" }));
    expect(edits.requestVideoEdit).toHaveBeenCalledWith("video_short", {
      version_id: clip.id,
      first_line: 2,
      last_line: 2,
      platform: "tiktok",
      layout: "blur",
      style: "word-box",
    });
    expect(await view.findByText(/Elaborazione 85%/)).toBeVisible();
    fireEvent.click(view.getByRole("button", { name: "Annulla" }));
    expect(edits.cancelVideoEdit).toHaveBeenCalledWith("j");
  });
});
