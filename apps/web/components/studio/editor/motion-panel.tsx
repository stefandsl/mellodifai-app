import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { VStack } from "@astryxdesign/core/VStack";

export function MotionPrompt({
  it,
  direction,
  onChange,
  picture,
  disabled,
  onSubmit,
}: {
  it: boolean;
  direction: string;
  onChange: (s: string) => void;
  picture: boolean;
  disabled: boolean;
  onSubmit: () => void;
}) {
  return (
    <VStack gap={3}>
      <TextArea
        label={it ? "Istruzioni per la grafica" : "Motion direction"}
        value={direction}
        onChange={onChange}
        htmlMaxLength={2000}
        isRequired
      />
      <Text>
        {picture
          ? it
            ? "Locale · 0 crediti"
            : "Local · 0 credits"
          : it
            ? "Per iniziare, renderizza il video originale."
            : "Render the original picture to begin."}
      </Text>
      <Button
        label={it ? "Rigenera la grafica" : "Regenerate graphics"}
        isDisabled={disabled}
        onClick={onSubmit}
      />
    </VStack>
  );
}

export function MotionComparison({
  it,
  original,
  candidate,
  from,
  to,
  busy,
  keep,
  discard,
}: {
  it: boolean;
  original: string;
  candidate: string;
  from: number;
  to: number;
  busy: boolean;
  keep: () => void;
  discard: () => void;
}) {
  return (
    <VStack gap={3}>
      <p role="status">
        {it ? "Grafica pronta per il confronto" : "Graphics ready to compare"}
      </p>
      {[
        [it ? "Originale" : "Original", original],
        [it ? "Alternativa" : "Alternative", candidate],
      ].map(
        ([label, url]) =>
          url && (
            <figure key={url}>
              <figcaption>{label}</figcaption>
              <video
                muted
                controls
                playsInline
                preload="metadata"
                className="w-full"
                aria-label={label}
                src={`${url}#t=${from},${to}`}
              />
            </figure>
          ),
      )}
      <Button
        label={it ? "Tieni questa grafica" : "Keep these graphics"}
        onClick={keep}
        isDisabled={busy}
      />
      <Button
        label={it ? "Scarta alternativa" : "Discard alternative"}
        onClick={discard}
        isDisabled={busy}
      />
    </VStack>
  );
}
