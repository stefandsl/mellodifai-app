import type { NextRequest } from "next/server";
import { welcomeRequest } from "@/lib/site/welcome-response";

export function GET(request: NextRequest) {
  return welcomeRequest(request);
}
export const POST = GET;
