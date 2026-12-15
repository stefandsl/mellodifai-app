import { startStudioNavigation } from "@/lib/studio/refresh";

// Next calls this immediately before dispatching navigate or restore.
export function onRouterTransitionStart(url: string) {
  startStudioNavigation(new URL(url, window.location.href).pathname);
}
