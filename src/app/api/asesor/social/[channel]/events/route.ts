import type { NextRequest } from "next/server";
import { socialInboxEventStream } from "@/lib/social-inbox-event-stream";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(request: NextRequest, context: { params: Promise<{ channel: string }> }) {
  return socialInboxEventStream(request, (await context.params).channel, false);
}
