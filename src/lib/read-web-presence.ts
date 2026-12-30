import { prisma } from "./prisma";
import { advisorConversationScope } from "./conversation-assignment";
import type { WebPresence } from "./web-presence";

export async function readWebPresence(ids: string[], advisorId?: string): Promise<Record<string, WebPresence>> {
  const rows = await prisma.webChatPresence.findMany({
    where: {
      conversationId: { in: ids },
      conversation: { is: {
        channel: "WEB", webInboxPhone: { not: null },
        ...(advisorId ? advisorConversationScope(advisorId) : {}),
      } },
    },
    select: { conversationId: true, lastSeenAt: true, onlineSince: true, onlineUntil: true },
  });
  return Object.fromEntries(rows.map(row => [row.conversationId, {
    lastSeenAt: row.lastSeenAt.getTime(),
    onlineSince: row.onlineSince?.getTime() ?? null,
    onlineUntil: row.onlineUntil?.getTime() ?? null,
  }]));
}
