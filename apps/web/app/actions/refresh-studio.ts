"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { isRemote } from "@/lib/remote";

// Render fresh route data with the action response. A canceled background action
// rejects without the router's GET fallback to a full document navigation.
export async function refreshStudioData() {
  if (isRemote(await headers())) return;
  refresh();
}
