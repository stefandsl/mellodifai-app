import { refreshStudioData } from "@/app/actions/refresh-studio";

export function refreshStudio() {
  // The feed reconciles again on its next poll if this request is interrupted.
  void refreshStudioData().catch(() => {});
}
