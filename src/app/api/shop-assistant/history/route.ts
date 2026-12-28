import { historyRecovery } from "@/lib/web-history-recovery";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { webChatState, webMode, readWebAgents, olderThan } from "@/lib/web-chat";
import { webFirstName } from "@/lib/web-assistant-shortcuts";
import { webIdentity } from "@/lib/web-inbox";
import { storedWebOrder } from "@/lib/web-order";
import { readMessageReply } from "@/lib/message-reply";
import { customerInvite } from "@/lib/web-calls";

export const dynamic = "force-dynamic";
export const POST = historyRecovery;

const querySchema = z.object({
  sessionId: z.string().uuid(),
});

const pageSize = 80;
const boundary = z.object({ createdAt: z.iso.datetime().pipe(z.coerce.date()), id: z.string().min(1).max(256) });
const historyCursor = z.object({ turns: boundary.nullable(), agents: boundary.nullable() }).strict();

/**
 * Restores a browser assistant after a customer returns through the same
 * private link. The random session identifier is intentionally required;
 * records are never listed globally.
 */
export async function GET(request: Request) {
  const parsed = querySchema.safeParse({ sessionId: request.headers.get("x-web-session") ?? new URL(request.url).searchParams.get("sessionId") });
  if (!parsed.success) return Response.json({ messages: [] }, { status: 400 });

  const headers = { "Cache-Control": "private, no-store" };
  const live = new URL(request.url).searchParams.has("live");
  // Both streams have independent page boundaries. Never accept a session from a cursor.
  let cursor: z.infer<typeof historyCursor> | undefined;
  const raw = request.headers.get("x-history-before");
  if (raw !== null) {
    try { cursor = historyCursor.parse(JSON.parse(decodeURIComponent(raw))); }
    catch { return new Response(null, { status: 400, headers }); }
  }
  const [state, agents] = await Promise.all([
    webChatState(parsed.data.sessionId),
    !live && cursor?.agents === null ? [] :
      readWebAgents(parsed.data.sessionId, live ? undefined : cursor?.agents ?? undefined, live ? pageSize : pageSize + 1),
  ]);
  const mode = webMode(state);
  if (live) {
    const incoming = state && !state.botEnabled ? customerInvite(parsed.data.sessionId, state.assignedUserId) : undefined;
    return Response.json({ mode, messages: agents, incoming }, { headers });
  }

  const rows = cursor?.turns === null ? [] : await prisma.shopAssistantLog.findMany({
    where: { sessionId: parsed.data.sessionId, ...olderThan(cursor?.turns) },
    select: { id: true, intent: true, userMessage: true, finalReply: true, replyPayload: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
  });

  // Agent messages are already chronological, the turn query is newest first.
  const moreAgents = agents.length > pageSize;
  const moreTurns = rows.length > pageSize;
  if (moreAgents) agents.shift();
  if (moreTurns) rows.pop();
  const edge = ({ id, createdAt }: { id: string; createdAt: Date }) => ({ id, createdAt });
  const older = moreAgents || moreTurns ? encodeURIComponent(JSON.stringify({
    agents: moreAgents ? edge(agents[0]) : null,
    turns: moreTurns ? edge(rows[rows.length - 1]) : null,
  })) : null;

  const turns = rows.reverse().flatMap((row) => !row.userMessage && !row.finalReply ? [] : [
      { id: `${row.id}:user`, role: "user", text: row.userMessage, createdAt: row.createdAt,
        replyTo: readMessageReply(row.replyPayload) ?? undefined,
        ...(row.intent === "web-order" ? { webOrder: storedWebOrder(row.replyPayload) } : {}),
        ...(row.intent === "web-voice" ? { voiceId: row.id } : {}),
        ...(row.intent === "web-photo" ? { photoId: row.id } : {}),
        ...(row.intent === "web-call" ? { meta: { intent: "web-call" } } : {}),
        ...(row.intent === "web-contact" ? { meta: { intent: "web-contact" } } : {}) },
      row.finalReply
        ? { ...(row.replyPayload && typeof row.replyPayload === "object" && !Array.isArray(row.replyPayload) ? row.replyPayload : {}),
            id: `${row.id}:assistant`, role: "assistant", text: row.finalReply, createdAt: row.createdAt }
        : null,
    ].filter(item => item !== null));
  const messages = [...turns, ...agents].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const { code, externalId } = webIdentity(parsed.data.sessionId, "");
  // The first page must restore the welcome state even if its events are on an older page.
  const sessionId = parsed.data.sessionId;
  const hasContact = rows.some(row => row.intent === "web-contact") || Boolean(!cursor && moreTurns &&
    await prisma.shopAssistantLog.findFirst({
      where: { sessionId, intent: "web-contact" }, select: { id: true },
    }));
  const messengerOrigin = !cursor && (
    rows.some(row => row.id.startsWith("messenger-")) || Boolean(moreTurns &&
      await prisma.shopAssistantLog.findFirst({
        where: { sessionId, id: { startsWith: "messenger-" } }, select: { id: true },
      }))
  );
  const contact = hasContact
    ? await prisma.chatContact.findUnique({
        where: { channel_externalId: { channel: "WEB", externalId } }, select: { name: true },
      })
    : null;
  const firstName = contact ? webFirstName(contact.name, code) : undefined;
  return Response.json({ chatCode: code, mode, messages, older, firstName, hasContact,
    messengerOrigin, needsMessengerContact: messengerOrigin && !hasContact }, { headers });
}

const readSchema = z.object({ ids: z.array(z.string().min(1).max(180)).min(1).max(20) }).strict();
export async function PATCH(request: Request) {
  const origin = URL.parse(request.headers.get("origin") || "");
  const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
  if (!origin || origin.host !== request.headers.get("host") || !session.success ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return new Response(null, { status: 403 });
  }
  const parsed = readSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  await prisma.chatMessage.updateMany({
    where: { id: { in: parsed.data.ids }, conversationId: webIdentity(session.data, "").conversationId,
      direction: "OUTBOUND", status: "sent" },
    data: { status: "read" },
  });
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
}
