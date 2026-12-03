import { refreshStudioData } from "@/app/actions/refresh-studio";

export const REFRESH_TIMEOUT_MS = 15_000;

type InFlight = {
  abandon: (reason: "pagehide" | "client-navigation") => void;
  pathname: string | null;
  cleanup: () => void;
};

// Keep at most one background refresh Server Action in Next.js's FIFO action
// queue so bursts cannot build a backlog that starves user actions.
let current: InFlight | null = null;
let pending = false;

function currentLocationPathname(): string | null {
  return typeof window !== "undefined" ? window.location.pathname : null;
}

function release(flight: InFlight, runPending: boolean, retry = false) {
  if (current !== flight) return;
  current = null;
  flight.cleanup();
  if (runPending && pending) runRefresh();
  else if (runPending && retry) runRefresh(false);
  else if (!runPending) pending = false;
}

function runRefresh(canRetry = true) {
  pending = false;
  const controller = new AbortController();
  const startPath = currentLocationPathname();
  const abandon = (reason: "pagehide" | "client-navigation") => {
    if (reason === "client-navigation") pending = true;
    controller.abort(reason);
    release(flight, reason !== "pagehide");
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const signal = Object.assign(controller.signal, {
    onStudioPostStart() {
      if (!controller.signal.aborted && timer === undefined) {
        timer = setTimeout(
          () => controller.abort("timeout"),
          REFRESH_TIMEOUT_MS,
        );
      }
    },
  });
  const onPageHide = () => abandon("pagehide");
  const onPopState = () => {
    if (startPath !== null && currentLocationPathname() === startPath) return;
    abandon("client-navigation");
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onPageHide, { once: true });
    window.addEventListener("popstate", onPopState);
  }
  const flight: InFlight = {
    abandon,
    pathname: startPath,
    cleanup: () => {
      clearTimeout(timer);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("popstate", onPopState);
      }
    },
  };
  current = flight;
  // Still run a queued refresh once if the in-flight request fails, times out,
  // or is abandoned by a client navigation; only pagehide drops a queued follow-up.
  const settle = () =>
    release(flight, true, canRetry && signal.reason === "timeout");
  try {
    // The client reducer consumes the signal before encoding the zero-argument action.
    const request: (signal: AbortSignal) => Promise<void> = refreshStudioData;
    void request(signal).then(settle, settle);
  } catch {
    settle();
  }
}

export function cancelStudioRefresh(nextPathname?: string) {
  if (
    current &&
    nextPathname !== undefined &&
    current.pathname === nextPathname
  ) {
    return;
  }
  current?.abandon("client-navigation");
}

export function refreshStudio() {
  if (current) {
    const pathname = currentLocationPathname();
    if (
      current.pathname !== null &&
      pathname !== null &&
      current.pathname !== pathname
    ) {
      current.abandon("client-navigation");
      return;
    }
    pending = true;
    return;
  }
  runRefresh();
}
