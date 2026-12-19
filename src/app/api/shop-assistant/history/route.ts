import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { webChatState, webMode, readWebAgents } from "@/lib/web-chat";
import { webIdentity } from "@/lib/web-inbox";
import { storedWebOrder } from "@/lib/web-order";
import { customerInvite } from "@/lib/web-calls";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  sessionId: z.string().uuid(),
});

/**
 * Restores a browser assistant after a customer returns through the same
 * private link. The random session identifier is intentionally required;
 * records are never listed globally.
 */
export async function GET(request: Request) {
  const parsed = querySchema.safeParse({ sessionId: request.headers.get("x-web-session") ?? new URL(request.url).searchParams.get("sessionId") });
  if (!parsed.success) return Response.json({ messages: [] }, { status: 400 });

  const headers = { "Cache-Control": "private, no-store" };
  const [state, agents] = await Promise.all([webChatState(parsed.data.sessionId), readWebAgents(parsed.data.sessionId)]);
  const mode = webMode(state);
  if (new URL(request.url).searchParams.has("live")) {
    const incoming = state && !state.botEnabled ? customerInvite(parsed.data.sessionId, state.assignedUserId) : undefined;
    return Response.json({ mode, messages: agents, incoming }, { headers });
  }

  const rows = await prisma.shopAssistantLog.findMany({
    where: { sessionId: parsed.data.sessionId },
    select: { id: true, intent: true, userMessage: true, finalReply: true, replyPayload: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 80,
  });

  const turns = rows.reverse().flatMap((row) => [
      { id: `${row.id}:user`, role: "user", text: row.userMessage, createdAt: row.createdAt,
        ...(row.intent === "web-order" ? { webOrder: storedWebOrder(row.replyPayload) } : {}),
        ...(row.intent === "web-voice" ? { voiceId: row.id } : {}),
        ...(row.intent === "web-call" ? { meta: { intent: "web-call" } } : {}),
        ...(row.intent === "web-contact" ? { meta: { intent: "web-contact" } } : {}) },
      row.finalReply
        ? { ...(row.replyPayload && typeof row.replyPayload === "object" && !Array.isArray(row.replyPayload) ? row.replyPayload : {}),
            id: `${row.id}:assistant`, role: "assistant", text: row.finalReply, createdAt: row.createdAt }
        : null,
    ].filter(item => item !== null));
  const messages = [...turns, ...agents].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return Response.json({ chatCode: webIdentity(parsed.data.sessionId, "").code, mode, messages }, { headers });
}
