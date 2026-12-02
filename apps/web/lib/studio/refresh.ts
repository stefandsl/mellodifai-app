import { refreshStudioData } from "@/app/actions/refresh-studio";

// Keep at most one background refresh Server Action in Next.js's FIFO action
// queue so bursts cannot build a backlog that starves user actions.
let inFlight = false;
let pending = false;

function finishRefresh() {
  inFlight = false;
  if (pending) runRefresh();
}

function runRefresh() {
  inFlight = true;
  pending = false;
  // Still run a queued refresh once if the in-flight request fails; document
  // navigation cancels any follow-up request on its own.
  void refreshStudioData().then(finishRefresh, finishRefresh);
}

export function refreshStudio() {
  if (inFlight) {
    pending = true;
    return;
  }
  runRefresh();
}
