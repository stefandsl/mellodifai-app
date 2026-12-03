import { cancelStudioRefresh } from "@/lib/studio/refresh";

// Next calls this immediately before dispatching navigate or restore. Queue
// the replacement now so the navigation publishes the last state to React.
export function onRouterTransitionStart(url: string) {
  cancelStudioRefresh(new URL(url, window.location.href).pathname);
}
