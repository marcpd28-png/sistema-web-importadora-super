import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createSuperBotRateLimiter, superBotRateLimitClientKey } from "@/lib/super-bot-security";
import { activeWebContact, webIdentity } from "@/lib/web-inbox";
import { nextPresence, type PresenceSnapshot } from "@/lib/web-presence";

const limit = createSuperBotRateLimiter({ perClientLimit: 120, globalLimit: 12000 });
const input = z.object({
  session: z.string().uuid(),
  id: z.string().uuid(),
  seq: z.coerce.number().int().positive().safe(),
  state: z.enum(["visible", "hidden"]),
});

export async function POST(request: Request) {
  const headers = request.headers;
  const origin = headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== headers.get("host")) {
    return new Response(null, { status: 403 });
  }
  if (!limit.check(superBotRateLimitClientKey(request)).allowed) return new Response(null, { status: 429 });
  const parsed = input.safeParse({
    session: headers.get("x-web-session"), id: headers.get("x-chat-tab"),
    seq: headers.get("x-chat-seq"), state: headers.get("x-chat-state"),
  });
  if (!parsed.success) return new Response(null, { status: 400 });
  const { session, id, seq, state } = parsed.data;
  const { conversationId } = webIdentity(session, "");
  await prisma.$transaction(async tx => {
    if (!await activeWebContact(tx, session)) return;
    // Serialize device changes without touching the inbox order or unread flags.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 1))`;
    const previous = await tx.webChatPresence.findUnique({
      where: { conversationId }, select: { tabs: true, onlineSince: true },
    });
    const update = nextPresence(previous as PresenceSnapshot | null, { id, seq, visible: state === "visible" }, Date.now());
    if (update) await tx.webChatPresence.upsert({
      where: { conversationId }, create: { conversationId, ...update }, update,
    });
  });
  return new Response(null, { status: 204 });
}
