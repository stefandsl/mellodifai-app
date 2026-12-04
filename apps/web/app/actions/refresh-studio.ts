"use server";

import { refresh } from "next/cache";

// Render fresh route data with the action response. A canceled background action
// rejects without the router's GET fallback to a full document navigation.
export async function refreshStudioData() {
  refresh();
}
