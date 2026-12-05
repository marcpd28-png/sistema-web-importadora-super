import { getMessageCenterSession } from "@/lib/auth";
import { advisorConversationScope } from "@/lib/conversation-assignment";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await getMessageCenterSession();
  if (!session) return Response.json({ error: "No autorizado." }, { status: 403 });
  const result = await prisma.conversation.aggregate({
    where: {
      ...(session.role === "ASESOR" ? advisorConversationScope(session.userId) : {}),
      channel: { not: "WHATSAPP" },
      unreadCount: { gt: 0 },
      NOT: { contact: { is: { externalId: { startsWith: "SIMULATOR:" } } } },
    },
    _sum: { unreadCount: true },
  });
  return Response.json({
    total: result._sum.unreadCount ?? 0,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
