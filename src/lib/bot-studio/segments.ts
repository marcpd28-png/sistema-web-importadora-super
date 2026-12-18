import type { Prisma } from "@prisma/client";
import { matches, type Target } from "./logic";

// Call only for a new customer turn, inside its transaction. No delivery,
// AI or assignment side effects. A concurrent edit cannot narrow the scope
// between matching a segment and inserting its membership.
export async function classifyTurn(
  tx: Prisma.TransactionClient, target: Target, message: string, receivedAt = new Date(),
) {
  if (!message.trim()) return;
  const { channel, conversationId } = target;
  const groups = await tx.$queryRaw<{ id: string; keywords: string[] }[]>`
    SELECT s.id, s.keywords FROM "BotSegment" s
    WHERE s.automatic AND ${channel} = ANY(s.channels)
      AND s."updatedAt" <= ${receivedAt}
      AND NOT EXISTS (
        SELECT 1 FROM "BotSegmentRemoval" r WHERE r."segmentId" = s.id
        AND r.channel = ${channel} AND r."conversationId" = ${conversationId}
        AND r."removedAt" >= ${receivedAt}
      )
    ORDER BY s.id FOR SHARE OF s`;
  const data = groups.filter(g => matches(message, g.keywords, "contains"))
    .map(g => ({ segmentId: g.id, channel, conversationId, source: "keyword" }));
  if (data.length) await tx.botSegmentMember.createMany({ data, skipDuplicates: true });
}
