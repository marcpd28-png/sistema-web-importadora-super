import { prisma } from "./prisma";
import { messengerTurn, socialConversation, socialRequest, type SocialChannel, type SocialMessage, type SocialPage } from "./social-inbox";

// The provider's list only includes the latest message. Walk backwards to
// the first unanswered incoming message, even across a page boundary.
export async function readSocialWait(id: string, channel: SocialChannel) {
  const { inbox } = await socialConversation(id, channel);
  const visited = new Set<string>();
  let cursor = "";
  let since: number | null = null;
  let activityAt = 0;
  while (!visited.has(cursor) && visited.size < 100) {
    visited.add(cursor);
    const params = new URLSearchParams({ perPage: "50" });
    if (cursor) params.set("cursor", cursor);
    const page = await socialRequest<SocialPage<SocialMessage>>(`/conversations/${id}/messages?${params}`);
    const turn = messengerTurn(page.data.filter(m => m.contactInboxId === inbox.id));
    activityAt = Math.max(activityAt, turn.activityAt);
    if (turn.pendingSince) since = Math.min(since ?? turn.pendingSince, turn.pendingSince);
    if (turn.lastReplyAt || !page.nextCursor) return { since, activityAt };
    cursor = page.nextCursor;
  }
  throw new Error("Social history pagination did not finish");
}

// A slow history read must never roll back a new reply or change ownership.
// Failed reads stay queued. Skip them for the rest of this pass.
export async function reconcileSocialWaits(channel: SocialChannel, afterId: string, limit: number) {
  const rows = await prisma.$queryRaw<{ conversationId: string; lastActivityAt: Date }[]>`
    SELECT "conversationId","lastActivityAt" FROM "SocialAdvisorQueue"
    WHERE "channel"=${channel} AND "needsReply" IS TRUE AND "waitNeedsSync" AND "conversationId" > ${afterId}
    ORDER BY "conversationId" LIMIT ${limit}`;
  let failed = 0;
  for (const row of rows) {
    try {
      const { since, activityAt } = await readSocialWait(row.conversationId, channel);
      if (activityAt > row.lastActivityAt.getTime()) continue;
      await prisma.$executeRaw`UPDATE "SocialAdvisorQueue"
        SET "pendingSince"=COALESCE(${since ? new Date(since) : null}::timestamptz, "pendingSince", "lastActivityAt"),
          "waitNeedsSync"=false
        WHERE "channel"=${channel} AND "conversationId"=${row.conversationId} AND "needsReply" IS TRUE
          AND "lastActivityAt"=${row.lastActivityAt}`;
    } catch { failed++; }
  }
  return { next: rows.length === limit ? rows.at(-1)!.conversationId : "", failed };
}
