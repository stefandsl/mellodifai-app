import type { KeyboardEvent } from "react";

// Suppress implicit form submission too. WebKit can end composition before
// delivering its confirming keydown, which still has the IME key code 229.
export function consumeSubmitEnter(event: KeyboardEvent): boolean {
  if (event.key !== "Enter") return false;
  event.preventDefault();
  return !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
}
