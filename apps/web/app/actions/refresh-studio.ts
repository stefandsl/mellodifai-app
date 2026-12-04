"use server";

import { refresh } from "next/cache";

// Render fresh route data with the action response.
export async function refreshStudioData() {
  refresh();
}
