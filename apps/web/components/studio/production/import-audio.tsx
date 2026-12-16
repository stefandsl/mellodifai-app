"use client";

import { LANGS, SOURCE_LICENCES, type SourceLicence } from "@mellodifai/shared";
import { cn } from "cn";
import { FileAudio2, LoaderCircle, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { importSong } from "@/app/actions/songs-from-songs";
import { useLocale } from "@/components/locale-provider";
import {
  AUDIO_ACCEPT,
  AUDIO_LIMIT_MB,
  audioProblem,
  inspectAudio,
  uploadAudio,
} from "@/lib/studio/audio-files";
import { st } from "@/lib/studio/i18n";
import { LICENCE_LABEL } from "@/lib/studio/song-source";
import { createClient } from "@/lib/supabase/browser";
import type { ReviewProps } from "./review";
import {
  Action,
  Caption,
  focus,
  hairline,
  heading,
  inlineAction,
  Picker,
  useText,
} from "./ui";

export function ImportAudio({ edition, review, save }: ReviewProps) {
  const t = useText();
  const locale = useLocale();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [licence, setLicence] = useState<SourceLicence | "">("");
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState("");
  const sending = useRef(false);
  const lang = LANGS.find((code) => code === edition.locale.split("-")[0]);
  const lyrics = review.lyrics ?? edition.lyrics;
  const choose = (file?: File) => {
    if (!file || busy) return;
    const issue = audioProblem(file);
    if (issue) {
      setFile(null);
      toast.error(
        issue === "tooBig"
          ? `${t("Limite", "Limit")} ${AUDIO_LIMIT_MB} MB`
          : t("Usa WAV, MP3 o FLAC.", "Use WAV, MP3 or FLAC."),
      );
      return;
    }
    setFile(file);
  };
  if (
    !lang ||
    lyrics.length > 5000 ||
    (edition.style ?? "").length > 1000 ||
    edition.title.length > 100
  )
    return (
      <Caption>
        {t(
          "Per la libreria usa una lingua supportata, un titolo entro 100 caratteri, uno stile entro 1.000 e un testo entro 5.000.",
          "The library requires a supported language, a title up to 100 characters, a style up to 1,000 and lyrics up to 5,000.",
        )}
      </Caption>
    );
  if (existing)
    return (
      <section>
        <Caption>
          {t(
            "L’audio è già stato importato. Se il collegamento manca, riapri la versione e seleziona il progetto in libreria.",
            "The audio was imported. If the link is missing, reopen this edition and select the project from the library.",
          )}
        </Caption>
        <Link href={`/projects/${existing}`} className={inlineAction}>
          {t("Apri progetto", "Open project")}
        </Link>
      </section>
    );
  return (
    <form
      className={cn("grid gap-3 border-t pt-4", hairline)}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!licence || !file || sending.current) return;
        setBusy(true);
        sending.current = true;
        try {
          if (!(await inspectAudio(file))) {
            toast.error(
              t("File audio illeggibile.", "Cannot decode the audio file."),
            );
            return;
          }
          const path = await uploadAudio(createClient(), file, file.name);
          const result = await importSong({
            title: edition.title,
            style: edition.style ?? "",
            lyrics,
            lang,
            upload: path,
            source: { kind: "upload", title: edition.title, licence },
          });
          if (!result.ok) {
            toast.error(result.error);
            return;
          }
          if (result.id) {
            setExisting(result.id);
            await save({ type: "link", project: result.id });
          } else
            toast.info(
              t(
                "Controlla il brano in Libreria prima di riprovare.",
                "Check the Library for the track before retrying.",
              ),
            );
          router.refresh();
        } catch {
          toast.error(
            t(
              "Importazione interrotta. Verifica la Libreria prima di riprovare.",
              "Import interrupted. Check the Library before retrying.",
            ),
          );
        } finally {
          setBusy(false);
          sending.current = false;
        }
      }}
    >
      <h3 className={heading}>
        {t("Aggiungi la registrazione", "Add the recording")}
      </h3>
      <Caption>
        {t(
          "Il motore locale prepara il file nella Libreria. Non genera una canzone e non consuma crediti.",
          "The local worker prepares your file in the Library. This does not generate music or spend credits.",
        )}
      </Caption>
      <label
        className={cn(
          focus,
          "relative flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-(--fg-muted) p-4 text-center text-sm hover:bg-(--surface-glass) focus-within:ring-2 focus-within:ring-(--brand)",
        )}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          choose(event.dataTransfer.files[0]);
        }}
      >
        {file ? <FileAudio2 /> : <Upload />}
        <strong className="font-medium wrap-anywhere">
          {file?.name ??
            t("Scegli o trascina il file", "Choose or drop a file")}
        </strong>
        <small>WAV · MP3 · FLAC · {AUDIO_LIMIT_MB} MB</small>
        <input
          type="file"
          className="sr-only"
          disabled={busy}
          accept={AUDIO_ACCEPT}
          onChange={(event) => choose(event.target.files?.[0])}
        />
      </label>
      <Picker
        label={st(locale, "imp.licence")}
        value={licence}
        onChange={(v) => setLicence(v as SourceLicence)}
      >
        <option value="">{t("Indica la licenza", "Choose a licence")}</option>
        {SOURCE_LICENCES.map((key) => (
          <option key={key} value={key}>
            {st(locale, LICENCE_LABEL[key])}
          </option>
        ))}
      </Picker>
      <Action kind="main" type="submit" disabled={!file || !licence || busy}>
        {busy ? <LoaderCircle className="animate-spin" /> : <Upload />}
        {t("Importa in Libreria", "Import to Library")}
      </Action>
    </form>
  );
}
