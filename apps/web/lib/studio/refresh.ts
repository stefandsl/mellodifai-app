import { refreshStudioData } from "@/app/actions/refresh-studio";

export const REFRESH_TIMEOUT_MS = 15_000;

type InFlight = {
  abandon: (reason: "pagehide" | "client-navigation") => void;
  dispatchedFrom: string | null;
  pathname: string | null;
  cleanup: () => void;
};

// Keep at most one background refresh Server Action in Next.js's FIFO action
// queue so bursts cannot build a backlog that starves user actions.
let current: InFlight | null = null;
let pending = false;
let navigationSequence = 0;
// Only listeners that need delivery confirmation register here. Capture them
// when their (possibly coalesced) request actually reaches the queue.
let waiting: Array<(delivered: boolean) => void> = [];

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
  const listeners = waiting;
  waiting = [];
  const confirm = (delivered: boolean) => {
    for (const resolve of listeners) resolve(delivered);
  };
  const controller = new AbortController();
  const startPath = currentLocationPathname();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let navigationFrom: string | null = null;
  let navigationSequenceFrom = navigationSequence;
  let awaitingCommit = false;
  const abandon = (reason: "pagehide" | "client-navigation") => {
    if (reason === "client-navigation") {
      pending = true;
      // Keep reading a started response. Its settlement dispatches the destination refresh.
      if (timer !== undefined) {
        const path = currentLocationPathname();
        if (awaitingCommit && path !== navigationFrom) release(flight, true);
        else if (!awaitingCommit && path === flight.pathname) {
          navigationFrom = path;
          navigationSequenceFrom = navigationSequence;
        }
        return;
      }
    }
    confirm(false);
    if (reason === "pagehide") {
      for (const resolve of waiting) resolve(false);
      waiting = [];
    }
    controller.abort(reason);
    release(flight, reason !== "pagehide");
  };
  const signal = Object.assign(controller.signal, {
    onStudioPostStart(url: string) {
      if (!controller.signal.aborted && timer === undefined) {
        // A retry can reach the head of Next's queue after navigation
        // resolves but before the browser commits its new pathname.
        if (typeof window !== "undefined") {
          flight.pathname = new URL(url, window.location.href).pathname;
        }
        timer = setTimeout(
          () => controller.abort("timeout"),
          REFRESH_TIMEOUT_MS,
        );
      }
    },
  });
  const onPageHide = (event: PageTransitionEvent) => {
    abandon("pagehide");
    if (event.persisted)
      window.addEventListener("pageshow", refreshStudio, { once: true });
  };
  const onPopState = () => {
    if (
      flight.pathname !== null &&
      currentLocationPathname() === flight.pathname
    )
      return;
    abandon("client-navigation");
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onPageHide, { once: true });
    window.addEventListener("popstate", onPopState);
  }
  const flight: InFlight = {
    abandon,
    dispatchedFrom: startPath,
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
  const settle = (delivered: boolean) => {
    if (current !== flight) return;
    const retry = canRetry && signal.reason === "timeout";
    if (retry) waiting.push(...listeners);
    else confirm(delivered && !signal.aborted);
    if (
      pending &&
      navigationFrom !== null &&
      navigationSequenceFrom === navigationSequence &&
      currentLocationPathname() === navigationFrom
    ) {
      // Dispatching while Next is navigating would publish the replacement's
      // unresolved promise over the destination. The pathname effect releases
      // the slot on commit. A canceled navigation has no pathname effect.
      awaitingCommit = true;
      clearTimeout(timer);
      timer = setTimeout(() => release(flight, true), REFRESH_TIMEOUT_MS);
      return;
    }
    release(flight, true, retry);
  };
  try {
    // The client reducer consumes the signal before encoding the zero-argument action.
    const request: (signal: AbortSignal) => Promise<void> = refreshStudioData;
    void request(signal).then(
      () => settle(true),
      () => settle(false),
    );
  } catch {
    settle(false);
  }
}

// A later transition can commit back to the same pathname before a POST settles.
export function startStudioNavigation(nextPathname: string) {
  if (nextPathname !== currentLocationPathname()) navigationSequence++;
  cancelStudioRefresh(nextPathname);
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
      current.dispatchedFrom !== pathname &&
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

export function refreshStudioConfirmed(): Promise<boolean> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    refreshStudio();
  });
}
