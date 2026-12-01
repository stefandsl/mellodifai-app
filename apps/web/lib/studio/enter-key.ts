import type { KeyboardEvent as ReactKeyboardEvent } from "react";

export function isImeKeydown(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

// Suppress implicit form submission too. WebKit can end composition before
// delivering its confirming keydown, which still has the IME key code 229.
export function consumeSubmitEnter(
  event: ReactKeyboardEvent | KeyboardEvent,
): boolean {
  if (event.key !== "Enter") return false;
  event.preventDefault();
  return !isImeKeydown("nativeEvent" in event ? event.nativeEvent : event);
}
