import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { webIdentity } from "@/lib/web-inbox";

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
  const parsed = querySchema.safeParse({ sessionId: new URL(request.url).searchParams.get("sessionId") });
  if (!parsed.success) return Response.json({ messages: [] }, { status: 400 });

  const rows = await prisma.shopAssistantLog.findMany({
    where: { sessionId: parsed.data.sessionId },
    select: { id: true, userMessage: true, finalReply: true, replyPayload: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 80,
  });

  return Response.json({
    chatCode: webIdentity(parsed.data.sessionId, "").code,
    messages: rows.reverse().flatMap((row) => [
      { id: `${row.id}:user`, role: "user", text: row.userMessage, createdAt: row.createdAt },
      row.finalReply
        ? { ...(row.replyPayload && typeof row.replyPayload === "object" && !Array.isArray(row.replyPayload) ? row.replyPayload : {}),
            id: `${row.id}:assistant`, role: "assistant", text: row.finalReply, createdAt: row.createdAt }
        : null,
    ].filter(Boolean)),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
