import { prisma } from "./prisma";
import { advisorConversationScope } from "./conversation-assignment";
import type { WebPresence } from "./web-presence";
import type { Prisma } from "@prisma/client";

export function onlineWebFilter(now: Date): Prisma.ConversationWhereInput {
  return {
    channel: "WEB", webInboxPhone: { not: null },
    webPresence: { is: { onlineSince: { not: null }, onlineUntil: { gt: now } } },
  };
}

// A registered phone owns a single inbox conversation, even across several devices.
export function countOnlineCustomers(now: Date, advisorId?: string) {
  return prisma.conversation.count({ where: {
    ...onlineWebFilter(now),
    ...(advisorId ? advisorConversationScope(advisorId) : {}),
    contact: { is: { OR: [{ externalId: null }, { NOT: { externalId: { startsWith: "SIMULATOR:" } } }] } },
  } });
}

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
