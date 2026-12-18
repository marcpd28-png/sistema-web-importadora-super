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
  // Prisma stores DateTime as UTC without a zone. Compare in UTC even on
  // PostgreSQL sessions configured for the store's local time.
  const groups = await tx.$queryRaw<{ id: string; keywords: string[] }[]>`
    SELECT s.id, s.keywords FROM "BotSegment" s
    WHERE s.automatic AND ${channel} = ANY(s.channels)
      AND s."updatedAt" <= (${receivedAt}::timestamptz AT TIME ZONE 'UTC')
      AND NOT EXISTS (
        SELECT 1 FROM "BotSegmentRemoval" r WHERE r."segmentId" = s.id
        AND r.channel = ${channel} AND r."conversationId" = ${conversationId}
        AND r."removedAt" >= (${receivedAt}::timestamptz AT TIME ZONE 'UTC')
      )
    ORDER BY s.id FOR SHARE OF s`;
  const data = groups.filter(g => matches(message, g.keywords, "contains"))
    .map(g => ({ segmentId: g.id, channel, conversationId, source: "keyword" }));
  if (data.length) await tx.botSegmentMember.createMany({ data, skipDuplicates: true });
}
