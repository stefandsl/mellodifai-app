"use client";
import { type TimelineOp, videoEffects } from "@mellodifai/shared";
import { useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { st } from "@/lib/studio/i18n";

const field =
  "min-h-10 rounded-xl bg-[var(--surface-2)] px-2 text-sm text-[var(--fg)]";
const presets = videoEffects.video_preset.shape.preset.options;
type Effect = (typeof presets)[number] | "reframe" | "target" | "loudness";
type EffectOption =
  | (typeof videoEffects.video_reframe.shape.aspect.options)[number]
  | (typeof videoEffects.video_reframe.shape.fit.options)[number]
  | (typeof videoEffects.video_target.shape.platform.options)[number];
export function TimelineEffects({
  segment,
  disabled,
  apply,
}: {
  segment: { start: number; end: number };
  disabled: boolean;
  apply: (op: TimelineOp) => Promise<void>;
}) {
  const lang = useLocale();
  const [effect, setEffect] = useState<Effect>("push-in");
  const effects = [...presets, "reframe", "loudness", "target"] as const;
  const input = (key: string, label: string, required = false) => (
    <label>
      {label}{" "}
      <input className={field} name={key} maxLength={200} required={required} />
    </label>
  );
  const select = (
    key: string,
    label: string,
    options: readonly EffectOption[],
  ) => (
    <label>
      {label}{" "}
      <select className={field} name={key}>
        {options.map((v) => (
          <option key={v} value={v}>
            {st(lang, `timeline.${v}`)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <form
      className="flex flex-wrap items-center gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const value = (key: string) => String(data.get(key) ?? "").trim();
        if (effect === "reframe")
          void apply({
            type: effect,
            aspect: videoEffects.video_reframe.shape.aspect.parse(
              value("aspect"),
            ),
            fit: videoEffects.video_reframe.shape.fit.parse(value("fit")),
          });
        else if (effect === "loudness")
          void apply({ type: effect, lufs: Number(value("lufs")) });
        else if (effect === "target")
          void apply({
            type: effect,
            platform: videoEffects.video_target.shape.platform.parse(
              value("platform"),
            ),
          });
        else
          void apply({
            type: "preset",
            preset: effect,
            from_sec:
              effect === "end-card" ? segment.end / 1000 : segment.start / 1000,
            to_sec:
              segment.end / 1000 +
              (effect === "end-card" ? Number(value("seconds")) : 0),
            text: value("text") || undefined,
            name: value("name") || undefined,
            role: value("role") || undefined,
            cta: value("cta") || undefined,
            handle: value("handle") || undefined,
          });
      }}
    >
      <label>
        {st(lang, "timeline.effect")}{" "}
        <select
          className={field}
          value={effect}
          onChange={(e) => setEffect(e.target.value as Effect)}
        >
          {effects.map((v) => (
            <option key={v} value={v}>
              {st(lang, `timeline.${v}`)}
            </option>
          ))}
        </select>
      </label>
      {effect === "reframe" && (
        <>
          {select(
            "aspect",
            st(lang, "timeline.aspect"),
            videoEffects.video_reframe.shape.aspect.options,
          )}
          {select(
            "fit",
            st(lang, "timeline.fit"),
            videoEffects.video_reframe.shape.fit.options,
          )}
        </>
      )}
      {effect === "target" &&
        select(
          "platform",
          st(lang, "vedit.platform"),
          videoEffects.video_target.shape.platform.options,
        )}
      {effect === "loudness" && (
        <label>
          {st(lang, "timeline.lufs")}{" "}
          <input
            className={field}
            name="lufs"
            type="number"
            step="any"
            min={-30}
            max={-9}
            defaultValue={-14}
            required
          />
        </label>
      )}
      {(effect === "hook-card" || effect === "hook-title") &&
        input("text", st(lang, "timeline.text"), true)}
      {(effect === "name-tag" || effect === "end-card") &&
        input("name", st(lang, "timeline.name"), true)}
      {effect === "name-tag" && input("role", st(lang, "timeline.role"))}
      {effect === "end-card" && (
        <>
          <label>
            {st(lang, "timeline.duration")}{" "}
            <input
              className={field}
              name="seconds"
              type="number"
              step="any"
              min={0.5}
              defaultValue={3}
              required
            />
          </label>
          {input("handle", st(lang, "timeline.handle"))}
          {input("cta", st(lang, "timeline.cta"))}
        </>
      )}
      <button type="submit" className={field} disabled={disabled}>
        {st(lang, "timeline.apply")}
      </button>
    </form>
  );
}
