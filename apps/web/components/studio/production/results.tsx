"use client";

import { cn } from "cn";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useLocale } from "@/components/locale-provider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Catalog, Result } from "@/lib/production/model";
import { IconButton, Segmented } from "../ui";
import { hairline, localDate, muted, Picker, useText } from "./ui";

export function Results({
  catalog,
  close,
  idea,
}: {
  catalog: Catalog;
  close: () => void;
  idea: (seed: string) => void;
}) {
  const t = useText();
  const lang = useLocale();
  const [format, setFormat] = useState<Result["format"]>("long");
  const [sort, setSort] = useState<"week" | "retention" | "subscribers">(
    "week",
  );
  const values = catalog.results
    .filter((r) => r.format === format)
    .sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity));
  const when = catalog.measuredAt ? localDate(catalog.measuredAt, lang) : "";
  const name = format === "long" ? t("Video lunghi", "Full videos") : "Shorts";
  const week = t("Viste settimanali", "Weekly views");
  const retention = t("Media vista", "Average viewed");
  const subscriptions = t("Iscritti", "Subscribers");
  const formatValue = (n: number | null) =>
    n === null ? "-" : n.toLocaleString(lang, { maximumFractionDigits: 2 });
  const metric = (r: Result) =>
    r.retention === null ? "-" : `${formatValue(r.retention)}%`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        closeLabel={t("Chiudi", "Close")}
        className="max-h-[90dvh] grid-rows-[auto_auto_auto_minmax(0,1fr)] overflow-hidden bg-(--surface-1) p-5 text-(--fg) sm:max-w-3xl"
      >
        <DialogTitle>
          {t("Risultati del canale", "Channel results")}
        </DialogTitle>
        <DialogDescription className={muted}>
          {t("Rapporto settimanale del", "Weekly report dated")} {when}.{" "}
          {t(
            "Seleziona + per partire da questi dati con una nuova idea.",
            "Use + to start a new idea from these numbers.",
          )}
        </DialogDescription>
        <section className="flex flex-wrap items-center justify-between gap-2">
          <Segmented<Result["format"]>
            value={format}
            label={t("Formato", "Format")}
            onChange={(v) => v && setFormat(v)}
            options={[
              { value: "long", label: t("Video lunghi", "Full videos") },
              { value: "short", label: "Shorts" },
            ]}
          />
          <Picker
            label={t("Ordina per", "Sort by")}
            value={sort}
            onChange={(v) => setSort(v as typeof sort)}
          >
            <option value="week">{week}</option>
            <option value="retention">{retention}</option>
            <option value="subscribers">{subscriptions}</option>
          </Picker>
        </section>
        <section className="min-h-0 overflow-auto scrollbar-thin">
          <table className="w-full table-fixed text-left text-sm tabular-nums">
            <thead className="sticky top-0 bg-(--surface-1)">
              <tr
                className={cn(muted, "text-xs [&>th]:py-3 [&>th]:font-medium")}
              >
                <th>{t("Titolo", "Title")}</th>
                <th className="w-16 text-right sm:w-24">
                  {t("Viste", "Views")}
                </th>
                <th className="w-16 text-right sm:w-24">{retention}</th>
                <th className="hidden w-20 text-right sm:table-cell">
                  {subscriptions}
                </th>
                <th className="w-11">
                  <b className="sr-only">{t("Nuova idea", "New idea")}</b>
                </th>
              </tr>
            </thead>
            <tbody>
              {values.map((r) => (
                <tr key={r.id} className={cn("border-t", hairline)}>
                  <td className="py-3 pr-2 text-pretty wrap-anywhere">
                    {r.title}
                    <small className={cn("block text-xs", muted)}>
                      {r.language}{" "}
                      <b className="font-normal sm:hidden">
                        · {subscriptions} {formatValue(r.subscribers)}
                      </b>
                    </small>
                  </td>
                  <td className="text-right">{formatValue(r.week)}</td>
                  <td className="text-right">{metric(r)}</td>
                  <td className="hidden text-right sm:table-cell">
                    {formatValue(r.subscribers)}
                  </td>
                  <td className="pl-2">
                    <IconButton
                      label={`${t("Nuova idea da", "New idea from")} ${r.title}`}
                      onClick={() =>
                        idea(
                          `${name} · ${when}\n${r.title}\n${week} ${formatValue(r.week)} · ${retention} ${metric(r)} · ${subscriptions} ${formatValue(r.subscribers)}\n`,
                        )
                      }
                    >
                      <Plus />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!values.length ? (
            <p className={cn("py-5", muted)}>
              {t(
                "Nessuna voce di questo formato nel rapporto.",
                "No entries in this format.",
              )}
            </p>
          ) : null}
        </section>
      </DialogContent>
    </Dialog>
  );
}
