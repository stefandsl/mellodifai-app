import { refreshStudioData } from "@/app/actions/refresh-studio";

export const REFRESH_TIMEOUT_MS = 15_000;

type Listener = (delivered: boolean) => void;
type Flight = {
  controller: AbortController;
  deadline?: ReturnType<typeof setTimeout>;
  listeners: Listener[];
};

let committedPath: string | null = null;
let navigating: string | null = null;
let fallback: ReturnType<typeof setTimeout> | undefined;
let current: Flight | null = null;
let pending: "refresh" | "retry" | null = null;
let waiting: Listener[] = [];

function clearNavigation() {
  clearTimeout(fallback);
  fallback = undefined;
  navigating = null;
}

function dispatchPending() {
  if (current) return;
  if (navigating !== null) {
    // Start the navigation fallback once the slot is free. If a streaming POST
    // times out, its retry still needs to wait for the pathname effect.
    fallback ??= setTimeout(() => {
      clearNavigation();
      dispatchPending();
    }, REFRESH_TIMEOUT_MS);
    return;
  }

  if (!pending) return;
  const canRetry = pending === "refresh";
  pending = null;
  const flight: Flight = {
    controller: new AbortController(),
    listeners: waiting,
  };
  waiting = [];
  current = flight;
  const signal = Object.assign(flight.controller.signal, {
    onStudioPostStart() {
      if (!signal.aborted) {
        flight.deadline = setTimeout(
          () => flight.controller.abort("timeout"),
          REFRESH_TIMEOUT_MS,
        );
      }
    },
  });
  const settle = (delivered: boolean) => {
    if (current !== flight) return;
    clearTimeout(flight.deadline);
    current = null;
    if (canRetry && signal.reason === "timeout") {
      waiting.push(...flight.listeners);
      pending ??= "retry";
    } else {
      for (const resolve of flight.listeners)
        resolve(delivered && !signal.aborted);
    }
    dispatchPending();
  };
  try {
    const request: (signal: AbortSignal) => Promise<void> = refreshStudioData;
    void request(signal).then(
      () => settle(true),
      () => settle(false),
    );
  } catch {
    settle(false);
  }
}

function cancelFlight(flight: Flight) {
  current = null;
  clearTimeout(flight.deadline);
  flight.controller.abort();
  for (const resolve of flight.listeners) resolve(false);
}

export function startStudioNavigation(target: string) {
  clearNavigation();
  if (target !== committedPath) {
    navigating = target;
    if (current) {
      pending = "refresh";
      if (current.deadline === undefined) cancelFlight(current);
    }
  }
  dispatchPending();
}

export function commitStudioPath(pathname: string) {
  committedPath = pathname;
  clearNavigation();
  dispatchPending();
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", (event) => {
    if (event.persisted && (current || pending)) {
      window.addEventListener("pageshow", refreshStudio, { once: true });
    }
    clearNavigation();
    if (current) cancelFlight(current);
    pending = null;
    for (const resolve of waiting) resolve(false);
    waiting = [];
  });
}

export function refreshStudio() {
  pending = "refresh";
  dispatchPending();
}

export function refreshStudioConfirmed(): Promise<boolean> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    refreshStudio();
  });
}
