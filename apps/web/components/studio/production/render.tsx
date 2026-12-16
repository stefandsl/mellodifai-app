"use client";

import type {
  MotionMode,
  Progress,
  RenderSpace,
} from "@mellodifai/shared/studio-motion";
import { cn } from "cn";
import {
  Clapperboard,
  Film,
  LoaderCircle,
  RefreshCw,
  Square,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cancelStudioVideo, renderStudioVideo } from "@/app/actions/production";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { captions } from "@/lib/production/captions";
import type { Recording } from "@/lib/production/model";
import { IconButton } from "../ui";
import { useWorkerState } from "../worker-state";
import {
  Action,
  Caption,
  clock,
  hairline,
  inlineAction,
  muted,
  useText,
} from "./ui";

type Status = {
  busy: boolean;
  preview: Progress | null;
  master: Progress | null;
  space: Record<MotionMode, RenderSpace | null>;
};
type Props = {
  motion: NonNullable<Recording["motion"]>;
  mode: MotionMode;
  from: number;
  seconds: number;
  lines: Recording["lines"];
  locale: string;
};

export function LocalRender({
  motion,
  mode,
  from,
  seconds,
  lines,
  locale,
}: Props) {
  const t = useText();
  const worker = useWorkerState();
  const [values, setValues] = useState<Status>();
  const [error, setError] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [working, setWorking] = useState(false);
  const [refresh, update] = useState(0);
  const endpoint = `/api/studio/render/${motion.id}`;
  const full = mode === "master";
  const progress = values?.[mode];
  const space = values?.space[mode];
  const size = (n: number) =>
    `${(n / 1024 ** 3).toLocaleString(t("it-IT", "en-GB"), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} GiB`;
  const running =
    progress?.state === "waiting" || progress?.state === "rendering";
  const ready = progress?.state === "ready";
  const start = Math.min(Math.max(0, seconds - 12), Math.max(0, from));
  const command = full
    ? t("Renderizza copia 4K", "Render 4K copy")
    : t("Renderizza 12 secondi", "Render 12 seconds");
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`${endpoint}?v=${refresh}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw Error();
        const result: Status = await response.json();
        if (controller.signal.aborted) return;
        setError(false);
        setValues(result);
        if (result.busy) timer = setTimeout(load, 2500);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [endpoint, refresh]);
  const run = async () => {
    setConfirm(false);
    setWorking(true);
    try {
      const answer = await renderStudioVideo({
        recipe: motion.id,
        mode,
        from: full ? 0 : start,
      });
      if (answer === "review")
        toast.error(
          t(
            "Approva prima il montaggio scelto.",
            "Approve the selected edit first.",
          ),
        );
      else if (answer === "busy")
        toast.info(
          t(
            "È già in corso un rendering locale.",
            "A local render is already running.",
          ),
        );
      else if (!answer || !["ready", "waiting"].includes(answer))
        setError(true);
    } catch {
      setError(true);
    } finally {
      setWorking(false);
      update((n) => n + 1);
    }
  };
  const cancel = async () => {
    if (!progress) return;
    setWorking(true);
    try {
      if (await cancelStudioVideo(progress.id))
        toast.info(t("Arresto richiesto.", "Cancellation requested."));
    } catch {
      setError(true);
    } finally {
      setWorking(false);
      update((n) => n + 1);
    }
  };
  const info = {
    failed: t(
      "Rendering interrotto. Verifica che il motore e i file originali siano disponibili.",
      "Render failed. Check the original files and local engine.",
    ),
    space: t(
      "Spazio libero insufficiente. Controlla il disco e riprova.",
      "Insufficient space. Check the drive and retry.",
    ),
    changed: t(
      "File cambiati. Aggiorna il catalogo locale.",
      "The files changed. Update the local catalog.",
    ),
    waiting: t("In attesa del motore locale", "Waiting for the desktop worker"),
    rendering: t("Rendering in corso", "Rendering"),
    ready: t("Copia pronta", "Copy ready"),
    cancelled: t("Rendering annullato.", "Render cancelled."),
  };
  return (
    <section className={cn("my-3 grid min-w-0 gap-2 border-y py-3", hairline)}>
      <header className="flex items-center justify-between gap-2">
        <strong className="flex items-center gap-2 font-medium">
          {full ? (
            <Film className="size-4" />
          ) : (
            <Clapperboard className="size-4" />
          )}
          {full
            ? t("Nuovo master 4K", "Fresh 4K master")
            : t("Prova dal motore", "Template preview")}
        </strong>
        <IconButton
          label={t("Aggiorna rendering", "Refresh render")}
          onClick={() => update((n) => n + 1)}
        >
          <RefreshCw />
        </IconButton>
      </header>
      {error ? (
        <Caption>
          {t(
            "Stato non disponibile. Riprova con Aggiorna.",
            "Status unavailable. Try Refresh.",
          )}
        </Caption>
      ) : progress ? (
        <p role="status" className={cn("text-xs", muted)}>
          {info[progress.state]}
          {running
            ? ` · ${progress.percent}%`
            : ready
              ? ` · ${clock(progress.from)} - ${clock(progress.from + progress.seconds)}`
              : ""}
        </p>
      ) : null}
      {running ? (
        <section className="flex items-center gap-2">
          <progress
            className="h-2 min-w-0 flex-1 accent-(--brand)"
            aria-label={t("Avanzamento", "Progress")}
            value={progress.percent}
            max={100}
          />
          <Action
            className="min-h-8 px-3 text-xs"
            disabled={working}
            onClick={cancel}
          >
            <Square />
            {t("Ferma", "Stop")}
          </Action>
        </section>
      ) : null}
      {ready && progress ? (
        <video
          key={progress.id}
          controls
          preload="metadata"
          playsInline
          className="aspect-video w-full rounded-xl bg-black"
          src={`${endpoint}?file=${mode}&id=${progress.id}`}
          aria-label={t("Nuovo rendering", "New render")}
        >
          <track
            kind="captions"
            src={captions(lines, progress.from, progress.seconds)}
            srcLang={locale}
            label={t("Testo sincronizzato", "Synced lyrics")}
          />
        </video>
      ) : null}
      {ready && progress ? (
        <a
          className={inlineAction}
          rel="noreferrer"
          target="_blank"
          href={`${endpoint}?file=${mode}&id=${progress.id}`}
        >
          {t("Apri copia", "Open copy")}
        </a>
      ) : null}
      {!running && (!ready || !full) ? (
        <>
          <Caption className="text-xs">
            {full
              ? t(
                  "Crea una copia separata sul PC. Nessun caricamento.",
                  "Creates a separate local copy. No upload.",
                )
              : t(
                  `Da ${clock(start)}, in 960 × 540. Usa il progetto originale senza applicare le note.`,
                  `From ${clock(start)}, at 960 × 540. Uses original project files without applying notes.`,
                )}
          </Caption>
          {values && !error && !values.busy && (!space?.enough || full) ? (
            <Caption className="text-xs">
              {!space
                ? t(
                    "Cartella di destinazione non disponibile.",
                    "Output folder unavailable.",
                  )
                : !space.dataReady
                  ? t(
                      "Libera spazio sul disco dati prima di avviare il rendering.",
                      "Free up space on the data drive before rendering.",
                    )
                  : t(
                      `${space.separate ? "Disco video" : "Disco dati"} · ${size(space.estimatedBytes)} stimati, ${size(space.availableBytes)} utilizzabili oltre la riserva.${space.enough ? "" : " Spazio insufficiente."}`,
                      `${space.separate ? "Video drive" : "Data drive"} · ${size(space.estimatedBytes)} estimated, ${size(space.availableBytes)} available above the reserve.${space.enough ? "" : " Insufficient space."}`,
                    )}
            </Caption>
          ) : null}
          <Action
            className="text-xs"
            disabled={
              working ||
              !values ||
              error ||
              values.busy ||
              !worker.online ||
              !space?.enough
            }
            onClick={() => (full ? setConfirm(true) : run())}
          >
            {working ? <LoaderCircle className="animate-spin" /> : null}
            {command} · {t("0 crediti", "0 credits")}
          </Action>
          {!worker.online ? (
            <Caption className="text-xs">
              {t("Motore locale offline.", "Desktop worker offline.")}
            </Caption>
          ) : values?.busy ? (
            <Caption className="text-xs">
              {t(
                "È già in corso un’altra prova.",
                "A different render is in progress.",
              )}
            </Caption>
          ) : null}
        </>
      ) : null}
      {confirm ? (
        <Dialog open onOpenChange={setConfirm}>
          <DialogContent
            className="bg-(--surface-1) text-(--fg)"
            closeLabel={t("Chiudi", "Close")}
          >
            <DialogTitle>
              {t("Creare un nuovo master?", "Create a new master?")}
            </DialogTitle>
            <DialogDescription className={muted}>
              {t(
                "Il PC renderizzerà l’intero video in 4K con i file del progetto originale. Le note rimangono indicazioni per il montaggio. Nessun invio, 0 crediti.",
                "The PC will render the entire 4K video from the original project files. Notes remain editing instructions. No upload, 0 credits.",
              )}
            </DialogDescription>
            <footer className="flex flex-wrap gap-2">
              <Action onClick={() => setConfirm(false)}>
                {t("Annulla", "Cancel")}
              </Action>
              <Action kind="main" onClick={run}>
                {t("Avvia rendering", "Start render")}
              </Action>
            </footer>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
