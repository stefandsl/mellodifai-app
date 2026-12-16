"use client";

import { useHotkeys } from "@astryxdesign/core/hooks";
import { cn } from "cn";
import { BarChart3, Inbox, Music2, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { saveReview } from "@/app/actions/production";
import {
  type Catalog,
  type Family,
  type Idea,
  pending,
  reviewOf,
  taskFor,
  type Workspace,
  withIdeas,
} from "@/lib/production/model";
import { IconButton } from "../ui";
import { Browse, type Entry, IdeaForm, VersionRail } from "./library";
import { Results } from "./results";
import {
  Action,
  action,
  Caption,
  hairline,
  heading,
  inlineAction,
  muted,
  Picker,
  type Save,
  useText,
} from "./ui";
import { Workbench } from "./workbench";

type DialogState =
  | { name: "idea"; group?: string; seed: string }
  | { name: "browse" | "results" };
type Props = {
  catalog: Catalog;
  projects: Family[];
  initial: Workspace;
  isLocal: boolean;
  hasStorageError: boolean;
  requested?: string;
};

export function ProductionStudio({
  catalog,
  initial,
  projects,
  isLocal,
  hasStorageError,
  requested,
}: Props) {
  const t = useText();
  const [state, setState] = useState(initial);
  const [selected, setSelected] = useState(requested);
  const [queue, setQueue] = useState(false);
  const [dialog, setDialog] = useState<DialogState>();
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const inFlight = useRef(false);
  const container = useRef<HTMLElement>(null);
  const local = useMemo(
    () => withIdeas(catalog.families, state),
    [catalog, state],
  );
  const families = useMemo(() => [...local, ...projects], [local, projects]);
  const entries: Entry[] = useMemo(
    () =>
      families.flatMap((family) =>
        family.editions.map((edition) => ({
          family,
          edition,
          task: taskFor(edition, reviewOf(edition, state)),
        })),
      ),
    [families, state],
  );
  const waiting = useMemo(
    () => entries.filter((entry) => pending(entry.task)),
    [entries],
  );
  const current =
    entries.find((entry) => entry.edition.id === selected) ??
    waiting[0] ??
    entries[0];
  const index = waiting.indexOf(current);
  const visible = useMemo(
    () =>
      queue ? waiting : entries.filter((e) => e.family === current?.family),
    [queue, waiting, entries, current],
  );
  const choose = (id: string, resetScroll = true) => {
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.set("v", id);
    window.history.replaceState(null, "", url);
    if (resetScroll && container.current) container.current.scrollTop = 0;
  };
  const select = (entry: Entry) => {
    if (!pending(entry.task)) setQueue(false);
    choose(entry.edition.id);
  };
  const save: Save = async (change) => {
    if (inFlight.current || conflict || !isLocal) return;
    inFlight.current = true;
    setSaving(true);
    try {
      const answer = await saveReview({
        revision: state.revision,
        edition: current?.edition.id,
        fingerprint: current?.edition.fingerprint,
        change,
      });
      if (!answer.ok) {
        if (answer.reason === "changed") setConflict(true);
        else
          toast.error(
            answer.reason === "invalid"
              ? t("Verifica i dati e riprova.", "Check your entries and retry.")
              : answer.reason === "access"
                ? t(
                    "Riapri l’app sul PC del proprietario.",
                    "Reopen the desktop app as its owner.",
                  )
                : t(
                    "Salvataggio non riuscito. Controlla il disco e riprova.",
                    "Could not save. Check the drive and retry.",
                  ),
          );
        return;
      }
      setState(answer.state);
      if (current && selected !== current.edition.id)
        choose(current.edition.id, false);
      if (
        queue &&
        current &&
        !pending(
          taskFor(current.edition, reviewOf(current.edition, answer.state)),
        )
      )
        setQueue(false);
      toast.success(t("Salvato sul PC", "Saved on this PC"), {
        duration: 1600,
        id: "studio-saved",
      });
      return answer.state;
    } catch {
      toast.error(
        t(
          "Connessione interrotta. Ricarica per verificare il salvataggio.",
          "Connection interrupted. Reload to verify your save.",
        ),
      );
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  const startIdea = (seed = "", group?: string) =>
    setDialog({ name: "idea", group, seed });
  const close = () => setDialog(undefined);
  useHotkeys([
    {
      keys: "mod+k",
      isDisabled: !!dialog || !entries.length,
      onPress: () => setDialog({ name: "browse" }),
    },
  ]);
  const add = async (idea: Idea) => {
    const data = await save({ type: "idea", idea });
    const item = data?.ideas.at(-1);
    if (item) {
      setQueue(false);
      choose(item.id);
      close();
    }
  };
  const projectsAvailable = entries.filter(
    (e) =>
      e.edition.source &&
      !Object.values(state.reviews).some(
        (r) => r.linkedProject === e.edition.source?.projectId,
      ),
  );
  return (
    <section
      ref={container}
      data-testid="production-studio"
      onPlayCapture={(event) => {
        for (const player of event.currentTarget.querySelectorAll<HTMLMediaElement>(
          "audio,video",
        )) {
          if (player !== event.target && !player.paused) player.pause();
        }
      }}
      className="@container h-full overflow-x-hidden overflow-y-auto scrollbar-thin"
    >
      <section className="mx-auto max-w-screen-2xl px-4 pt-4 pb-12 @xl:px-6 @4xl:px-7 @4xl:pt-6 @6xl:px-10 @7xl:pt-8">
        <header className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-3 @5xl:mb-5">
          <h1 className="text-xl font-semibold tracking-tight @2xl:text-2xl">
            {t("Regia", "Studio")}
          </h1>
          {current ? (
            <Picker
              value={current.family.id}
              label={t("Famiglia di brani", "Song family")}
              className="order-last w-full @3xl:order-none @3xl:w-auto @3xl:max-w-72 @3xl:flex-1"
              onChange={(id) => {
                const target = entries.find((e) => e.family.id === id);
                if (target) {
                  setQueue(false);
                  select(target);
                }
              }}
            >
              {families.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title} ({f.editions.length})
                </option>
              ))}
            </Picker>
          ) : null}
          <nav className="ml-auto flex items-center justify-end gap-1.5 @md:gap-2">
            {current ? (
              <Action
                kind={queue ? "white" : "quiet"}
                className="gap-1.5 px-2.5 text-xs @lg:px-3 @lg:text-sm"
                aria-label={`${t("Da decidere", "Needs review")} ${waiting.length}`}
                aria-pressed={queue}
                disabled={!waiting.length}
                onClick={() => {
                  setQueue(!queue);
                  if (!queue && index < 0 && waiting[0]) select(waiting[0]);
                }}
              >
                <Inbox />
                <b className="hidden font-medium @min-[23rem]:inline">
                  {t("Da decidere", "Needs review")}
                </b>
                <strong className="tabular-nums">{waiting.length}</strong>
              </Action>
            ) : null}
            {catalog.results.length ? (
              <IconButton
                className="size-10"
                label={t("Risultati del canale", "Channel results")}
                onClick={() => setDialog({ name: "results" })}
              >
                <BarChart3 />
              </IconButton>
            ) : null}
            {isLocal ? (
              <Action
                kind="main"
                className="px-3 @md:px-4"
                onClick={() => startIdea()}
                aria-label={t("Nuova idea", "New idea")}
              >
                <Plus />
                <b className="hidden font-semibold @md:inline">
                  {t("Nuova idea", "New idea")}
                </b>
                <b className="font-semibold @md:hidden">{t("Idea", "Idea")}</b>
              </Action>
            ) : (
              <Link href="/create" className={action("main")}>
                <Plus />
                {t("Crea", "Create")}
              </Link>
            )}
          </nav>
        </header>
        {conflict || hasStorageError ? (
          <aside
            role="alert"
            className={cn(
              "mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4",
              hairline,
            )}
          >
            <p>
              {conflict
                ? t(
                    "Un’altra finestra ha salvato una modifica. Copia eventuali bozze e ricarica.",
                    "Another window saved a change. Copy any drafts and reload.",
                  )
                : t(
                    "Il catalogo locale non è leggibile. I dati sono rimasti intatti.",
                    "Cannot read the local catalog. Your data is unchanged.",
                  )}
            </p>
            <button
              type="button"
              className={inlineAction}
              onClick={() => window.location.reload()}
            >
              <RefreshCw />
              {t("Ricarica", "Reload")}
            </button>
          </aside>
        ) : null}
        {current ? (
          <>
            <VersionRail
              entries={visible}
              selected={current.edition.id}
              select={select}
              browse={() => setDialog({ name: "browse" })}
            />
            <Workbench
              key={current.edition.id}
              entry={current}
              review={reviewOf(current.edition, state)}
              save={save}
              projects={projectsAvailable}
              isSaving={saving || conflict}
              create={
                isLocal && !current.edition.source
                  ? () => startIdea("", current.family.id)
                  : undefined
              }
              next={
                waiting.length > (index < 0 ? 0 : 1)
                  ? () => select(waiting[(index + 1) % waiting.length])
                  : undefined
              }
            />
          </>
        ) : (
          <section className="mx-auto grid max-w-md justify-items-center gap-4 py-16 text-center">
            <Music2 className={cn("size-10", muted)} />
            <h2 className={heading}>
              {t("La tua prima canzone", "Your first song")}
            </h2>
            <Caption>
              {isLocal
                ? t(
                    "Parti da un’idea o importa una registrazione dalla Libreria.",
                    "Start with an idea or import a recording from the Library.",
                  )
                : t(
                    "Crea un progetto per seguire qui testi, registrazioni e video.",
                    "Start a project to review lyrics, recordings and videos here.",
                  )}
            </Caption>
            <Link href="/create" className={action()}>
              {t("Crea brano", "Create song")}
            </Link>
          </section>
        )}
      </section>
      {dialog?.name === "browse" ? (
        <Browse
          entries={entries}
          selected={current?.edition.id}
          select={select}
          close={close}
        />
      ) : null}
      {dialog?.name === "idea" ? (
        <IdeaForm
          families={local}
          group={dialog.group}
          seed={dialog.seed}
          onSave={add}
          close={close}
          isSaving={saving}
        />
      ) : null}
      {dialog?.name === "results" ? (
        <Results
          catalog={catalog}
          idea={(seed) => startIdea(seed)}
          close={close}
        />
      ) : null}
    </section>
  );
}
