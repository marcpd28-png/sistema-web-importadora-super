import { prisma } from './prisma';
import { nextQueueAdvisor } from './advisor-rotation';
import { messengerPreview, SocialInboxError, socialConversationDisplayName, type SocialConversation, type SocialMessage } from './social-inbox';

export type QueueSource = SocialConversation & { createdAt: string; lastActivityAt: string | null };
type QueueState = { startedAt: Date; lastSyncedAt: Date | null; lastAdvisorId: string | null };
const channel = 'messenger';

export async function queueState(): Promise<QueueState> {
  const rows = await prisma.$queryRaw<QueueState[]>`SELECT * FROM "SocialAdvisorQueueState" WHERE "channel"=${channel}`;
  if (!rows[0]) throw new Error('Messenger queue has not been initialized');
  return rows[0];
}

/** One transaction serializes the durable turn and assignments, including simultaneous arrivals. */
export async function syncQueueConversations(conversations: QueueSource[]) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(748391, 1)`;
    const [state] = await tx.$queryRaw<QueueState[]>`SELECT * FROM "SocialAdvisorQueueState" WHERE "channel"=${channel} FOR UPDATE`;
    if (!state) throw new Error('Messenger queue has not been initialized');
    const advisors = await tx.user.findMany({ where: { role: 'ASESOR' }, select: { id: true, email: true, createdAt: true } });
    let lastId = state.lastAdvisorId;
    const ordered = [...conversations].sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt) || (BigInt(a.id)<BigInt(b.id)?-1:1));
    for (const conversation of ordered) {
      const createdAt = new Date(conversation.createdAt);
      const { preview, needsReply, activityAt, pendingSince } = messengerPreview(conversation);
      const activity = new Date(activityAt || conversation.createdAt);
      if (!Number.isFinite(createdAt.getTime()) || !Number.isFinite(activity.getTime()) || createdAt < state.startedAt) continue;
      if (!conversation.contactInboxes.some(i => i.channel === channel)) continue;
      const name = socialConversationDisplayName(conversation, channel);
      const since = needsReply && pendingSince ? new Date(pendingSince) : null;
      await tx.$executeRaw`INSERT INTO "SocialAdvisorQueue" AS q
        ("channel","conversationId","name","preview","needsReply","botEnabled","lastActivityAt","createdAt","pendingSince","waitNeedsSync")
        VALUES (${channel},${conversation.id},${name},${preview},${needsReply},${conversation.botEnabled},${activity},${createdAt},${since},${needsReply === true})
        ON CONFLICT ("channel","conversationId") DO UPDATE SET "name"=EXCLUDED."name",
        "preview"=CASE WHEN EXCLUDED."needsReply" IS NULL THEN q."preview" ELSE EXCLUDED."preview" END,
        "needsReply"=COALESCE(EXCLUDED."needsReply", q."needsReply"),
        "pendingSince"=CASE
          WHEN EXCLUDED."needsReply" IS FALSE THEN NULL
          WHEN EXCLUDED."needsReply" IS NULL THEN q."pendingSince"
          WHEN q."needsReply" IS TRUE THEN LEAST(q."pendingSince", EXCLUDED."pendingSince")
          ELSE EXCLUDED."pendingSince" END,
        "waitNeedsSync"=CASE
          WHEN EXCLUDED."needsReply" IS FALSE THEN false
          WHEN EXCLUDED."needsReply" IS NULL THEN q."waitNeedsSync"
          ELSE q."waitNeedsSync" OR q."needsReply" IS NOT TRUE OR q."pendingSince" IS NULL
            OR q."lastActivityAt" < EXCLUDED."lastActivityAt" END,
        "botEnabled"=EXCLUDED."botEnabled", "lastActivityAt"=EXCLUDED."lastActivityAt"
        WHERE q."lastActivityAt" < EXCLUDED."lastActivityAt"
          OR (q."lastActivityAt" = EXCLUDED."lastActivityAt"
            AND NOT (q."needsReply" IS TRUE AND EXCLUDED."needsReply" IS FALSE))`;
    }
    // Preserve active owners. If a user is deleted or no longer an advisor, return that work to rotation.
    const unassigned = await tx.$queryRaw<{conversationId:string}[]>`SELECT q."conversationId" FROM "SocialAdvisorQueue" q
      LEFT JOIN "User" u ON u.id=q."advisorId" WHERE q."channel"=${channel} AND (u.id IS NULL OR u.role::text <> 'ASESOR')
      ORDER BY q."createdAt", q."conversationId"::bigint`;
    for (const row of unassigned) {
      const advisor = nextQueueAdvisor(advisors, lastId);
      if (!advisor) break;
      await tx.$executeRaw`UPDATE "SocialAdvisorQueue" SET "advisorId"=${advisor.id}, "assignedAt"=now()
        WHERE "channel"=${channel} AND "conversationId"=${row.conversationId}`;
      lastId = advisor.id;
    }
    await tx.$executeRaw`UPDATE "SocialAdvisorQueueState" SET "lastAdvisorId"=${lastId} WHERE "channel"=${channel}`;
  }, { timeout: 20000 });
}

export async function requireSocialQueueAccess(session: {role:string; userId:string}, requestedChannel:string, id:string) {
  if (session.role === 'ADMIN' || requestedChannel !== channel) return;
  const rows = await prisma.$queryRaw<{advisorId:string|null}[]>`SELECT "advisorId" FROM "SocialAdvisorQueue"
    WHERE "channel"=${channel} AND "conversationId"=${id}`;
  if (rows[0]?.advisorId !== session.userId) throw new SocialInboxError('Esta conversación no está asignada a tu cola.',404);
}

function namePattern(keyword: string) {
  return '%' + keyword.replace(/[\\%_]/g, '\\$&') + '%';
}

// Only the admin route requests team totals. Count conversations before
// pagination, independently of bot handoff and of the selected team member.
export async function countMessengerReplies(keyword: string, advisorId: string | null) {
  const groups = await prisma.$queryRaw<{ advisorId: string | null; count: number }[]>`
    SELECT "advisorId", COUNT(*)::int AS count FROM "SocialAdvisorQueue"
    WHERE "channel"=${channel} AND "needsReply" IS TRUE AND "name" ILIKE ${namePattern(keyword)}
      AND (${advisorId}::text IS NULL OR "advisorId"=${advisorId})
    GROUP BY "advisorId"`;
  const total = groups.reduce((sum, row) => sum + row.count, 0);
  if (advisorId !== null) return { total };
  return {
    total,
    byAdvisor: Object.fromEntries(groups.map(row => [row.advisorId ?? "unassigned", row.count])),
  };
}

export async function listAdvisorQueue(
  scope: string | { admin: true; advisorId: string | null },
  view: string,
  keyword: string,
  cursor: string | null,
) {
  let offset = 0;
  if (cursor) { if (!/^\d{1,8}$/.test(cursor)) throw new SocialInboxError('Cursor no válido.',400); offset=Number(cursor); }
  const advisorId = typeof scope === 'string' ? scope : scope.advisorId;
  const pending = view === 'pending';
  const unanswered = view === 'unanswered';
  const [rows, replyCounts] = await Promise.all([
    prisma.$queryRaw<{
      id: string; name: string; preview: string; botEnabled: boolean; assignedAdvisorName: string | null;
      needsReply: boolean | null; lastActivityAt: Date; pendingSince: Date | null;
    }[]>`SELECT q."conversationId" as id,q."name",q."preview",q."botEnabled",q."needsReply",q."lastActivityAt",
        q."pendingSince", u."name" AS "assignedAdvisorName"
      FROM "SocialAdvisorQueue" q LEFT JOIN "User" u ON u.id=q."advisorId"
      WHERE q."channel"=${channel} AND (${advisorId}::text IS NULL OR q."advisorId"=${advisorId})
        AND (NOT ${pending} OR NOT q."botEnabled") AND q."name" ILIKE ${namePattern(keyword)}
        AND (NOT ${unanswered} OR q."needsReply" IS TRUE)
      ORDER BY CASE WHEN ${unanswered} THEN COALESCE(q."pendingSince", q."lastActivityAt") END ASC,
        q."lastActivityAt" DESC,q."conversationId" DESC LIMIT 31 OFFSET ${offset}`,
    countMessengerReplies(keyword, typeof scope === 'string' ? scope : null),
  ]);
  return {
    replyCounts,
    data: rows.slice(0,30).map(({ lastActivityAt, pendingSince, ...row }) => ({
      ...row, activityAt: lastActivityAt.getTime(),
      pendingSince: row.needsReply ? (pendingSince ?? lastActivityAt).getTime() : null,
    })),
    nextCursor: rows.length > 30 ? String(offset + 30) : null,
  };
}

export async function markQueueHumanReply(id: string, message: SocialMessage) {
  const sentAt = new Date(message.createdAt);
  if (message.messageType !== "outgoing" || message.sendError || message.deletedAt || message.systemEvent || !Number.isFinite(sentAt.getTime())) return;
  // Only supersede older activity. An incoming message may have been saved
  // in the same millisecond while the acknowledgement was in flight.
  await prisma.$executeRaw`UPDATE "SocialAdvisorQueue" SET "botEnabled"=false, "needsReply"=false,
    "pendingSince"=NULL, "waitNeedsSync"=false,
    "preview"=${message.text || 'Archivo adjunto'}, "lastActivityAt"=${sentAt}
    WHERE "channel"=${channel} AND "conversationId"=${id} AND "lastActivityAt" < ${sentAt}`;
}

export async function queueDetails(ids:string[]) {
  type Detail = { conversationId: string; name: string | null; pendingSince: Date | null };
  if (!ids.length) return new Map<string, Detail>();
  const rows = await prisma.$queryRaw<Detail[]>`SELECT q."conversationId",u.name,q."pendingSince" FROM "SocialAdvisorQueue" q
    LEFT JOIN "User" u ON u.id=q."advisorId" WHERE q.channel=${channel} AND q."conversationId"=ANY(${ids}::text[])`;
  return new Map(rows.map(r=>[r.conversationId,r]));
}

export async function transferQueueConversations(ids: string[], sourceId: string, advisorId: string) {
  const uniqueIds = [...new Set(ids)];
  return prisma.$transaction(async tx => {
    const target = await tx.user.findFirst({ where: { id: advisorId, role: "ASESOR" }, select: { id: true } });
    if (!target || advisorId === sourceId) throw new SocialInboxError("Selecciona otra asesora.", 400);
    const count = await tx.$executeRaw`UPDATE "SocialAdvisorQueue" SET "advisorId"=${advisorId}, "assignedAt"=now()
      WHERE "channel"=${channel} AND "advisorId"=${sourceId} AND "conversationId"=ANY(${uniqueIds}::text[])`;
    if (count !== uniqueIds.length) throw new SocialInboxError("La asignación cambió. Actualiza la bandeja.", 409);
    return count;
  });
}
