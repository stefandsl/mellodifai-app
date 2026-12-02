import { refreshStudioData } from "@/app/actions/refresh-studio";

export const REFRESH_TIMEOUT_MS = 15_000;

type InFlight = {
  controller: AbortController;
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

function release(flight: InFlight, runPending: boolean) {
  if (current !== flight) return;
  current = null;
  flight.cleanup();
  if (runPending && pending) runRefresh();
  else if (!runPending) pending = false;
}

function runRefresh() {
  pending = false;
  const controller = new AbortController();
  const startPath = currentLocationPathname();
  const onTimeout = () => controller.abort("timeout");
  const onPageHide = () => controller.abort("pagehide");
  const onPopState = () => {
    if (startPath !== null && currentLocationPathname() === startPath) return;
    controller.abort("client-navigation");
  };
  const timer = setTimeout(onTimeout, REFRESH_TIMEOUT_MS);
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onPageHide, { once: true });
    window.addEventListener("popstate", onPopState);
  }
  const onAbort = () => {
    release(flight, controller.signal.reason !== "pagehide");
  };
  controller.signal.addEventListener("abort", onAbort, { once: true });
  const flight: InFlight = {
    controller,
    pathname: startPath,
    cleanup: () => {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", onAbort);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("popstate", onPopState);
      }
    },
  };
  current = flight;
  // Still run a queued refresh once if the in-flight request fails, times out,
  // or is abandoned by a client navigation; only pagehide drops a queued follow-up.
  const settle = () => release(flight, true);
  try {
    void refreshStudioData().then(settle, settle);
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
  current?.controller.abort("client-navigation");
}

export function refreshStudio() {
  if (current) {
    const pathname = currentLocationPathname();
    if (
      current.pathname !== null &&
      pathname !== null &&
      current.pathname !== pathname
    ) {
      pending = true;
      current.controller.abort("client-navigation");
      return;
    }
    pending = true;
    return;
  }
  runRefresh();
}
