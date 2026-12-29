import { assignOpenWork } from "./shared-attention";
import { Prisma } from '@prisma/client';
import type { ReplyCounts } from './inbox-wait';
import { prisma } from './prisma';
import {inboxSignals} from "./desk-priority";
import { messengerTurn, socialPreview, SocialInboxError, socialConversationDisplayName, type SocialChannel, type SocialConversation, type SocialMessage } from './social-inbox';

export type QueueSource = SocialConversation & { createdAt: string; lastActivityAt: string | null };
type QueueState = { startedAt: Date; lastSyncedAt: Date | null; lastAdvisorId: string | null };

export async function queueState(channel: SocialChannel = 'messenger'): Promise<QueueState> {
  const rows = await prisma.$queryRaw<QueueState[]>`SELECT * FROM "SocialAdvisorQueueState" WHERE "channel"=${channel}`;
  if (!rows[0]) throw new Error(channel + ' queue has not been initialized');
  return rows[0];
}

/** Serialize index refreshes. Provider activity never assigns or releases a chat. */
export async function syncQueueConversations(conversations: QueueSource[], channel: SocialChannel = 'messenger') {
  return prisma.$transaction(async tx => {
    if (channel === 'messenger') await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(748391, 1)`;
    const [state] = await tx.$queryRaw<QueueState[]>`SELECT * FROM "SocialAdvisorQueueState" WHERE "channel"=${channel} FOR UPDATE`;
    if (!state) throw new Error(channel + ' queue has not been initialized');
    const ordered = [...conversations].sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt) || (BigInt(a.id)<BigInt(b.id)?-1:1));
    const staff: Prisma.SocialMessageAuthorCreateManyInput[] = [];
    for (const conversation of ordered) {
      const createdAt = new Date(conversation.createdAt);
      const { preview, needsReply, activityAt, pendingSince } = socialPreview(conversation, channel);
      const activity = new Date(activityAt || conversation.createdAt);
      if (!Number.isFinite(createdAt.getTime()) || !Number.isFinite(activity.getTime()) || createdAt < state.startedAt) continue;
      if (!conversation.contactInboxes.some(i => i.channel === channel)) continue;
      // The provider also marks webhook echoes (including bot messages) as
      // "user". Only an identified provider user proves an external reply.
      // Desk replies are signed separately when the provider accepts them.
      for (const message of conversation.messages ?? []) {
        if (message.senderType !== "user" || !message.senderId || !messengerTurn([message]).lastReplyAt ||
            !conversation.contactInboxes.some(i => i.channel === channel && i.id === message.contactInboxId)) continue;
        staff.push({ workspaceId: process.env.SOCIAL_INBOX_WORKSPACE_ID || "", channel,
          conversationId: conversation.id, messageId: message.id, authorName: "Equipo" });
      }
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
    if (staff.length) await tx.socialMessageAuthor.createMany({ data: staff, skipDuplicates: true });
  }, { timeout: 20000 });
}

export async function requireSocialQueueAccess(session: {role:string; userId:string}, requestedChannel:string, id:string) {
  if (session.role === 'ADMIN') return;
  // The synchronizer refreshes the index every five seconds. Compare the
  // actual state, including assignedAt (even for a transfer out and back).
  const rows = await prisma.$queryRaw<{advisorId:string|null; revision:string}[]>`SELECT "advisorId",
    encode(sha256(convert_to(row_to_json(q)::text, 'UTF8')), 'hex') AS revision FROM "SocialAdvisorQueue" q
    WHERE "channel"=${requestedChannel} AND "conversationId"=${id}`;
  if (!rows[0] || (rows[0].advisorId !== null && rows[0].advisorId !== session.userId)) throw new SocialInboxError('Esta conversación no está asignada a tu cola.',404);
  return rows[0].revision;
}

function namePattern(keyword: string) {
  return '%' + keyword.replace(/[\\%_]/g, '\\$&') + '%';
}

// Only the admin route requests team totals. Count conversations before
// pagination, independently of bot handoff and of the selected team member.
async function countReplies(channel: SocialChannel, keyword: string, advisorId: string | null): Promise<ReplyCounts> {
  const groups = await prisma.$queryRaw<{ advisorId: string | null; count: number }[]>`
    SELECT "advisorId", COUNT(*)::int AS count FROM "SocialAdvisorQueue"
    WHERE "channel"=${channel} AND "needsReply" IS TRUE AND "name" ILIKE ${namePattern(keyword)}
      AND (${advisorId}::text IS NULL OR "advisorId" IS NULL OR "advisorId"=${advisorId})
    GROUP BY "advisorId"`;
  const total = groups.reduce((sum, row) => sum + row.count, 0);
  if (advisorId !== null || channel === 'tiktok') return { total };
  return {
    total,
    byAdvisor: Object.fromEntries(groups.map(row => [row.advisorId ?? "unassigned", row.count])),
  };
}

export async function listAdvisorQueue(
  scope: string | { admin: true; advisorId: string | null } | { shared: 'tiktok'; viewer?: string },
  view: string,
  keyword: string,
  cursor: string | null,
  mobile?: { mine: string | null; unassigned: boolean; viewer: string; byActivity: boolean },
) {
  let offset = 0;
  if (cursor) { if (!/^\d{1,8}$/.test(cursor)) throw new SocialInboxError('Cursor no válido.',400); offset=Number(cursor); }
  const channel = typeof scope !== 'string' && 'shared' in scope ? scope.shared : 'messenger';
  const viewer = typeof scope === 'string' ? scope : 'shared' in scope ? scope.viewer ?? null : null;
  const filter = typeof scope !== 'string' && 'admin' in scope ? scope.advisorId : null;
  const pending = view === 'pending';
  const unanswered = view === 'unanswered';
  const firstContact = view === 'withoutHuman' ? Prisma.sql`
    AND NOT EXISTS (
      SELECT 1 FROM "SocialMessageAuthor" a
      WHERE a."workspaceId"=${process.env.SOCIAL_INBOX_WORKSPACE_ID || ""}
        AND a.channel=q.channel AND a."conversationId"=q."conversationId"
        AND a."authorName" NOT IN ('Astra', 'Super Bot')
    )` : Prisma.empty;
  // An advisor can see shared work and her own chats. Admin filters are exact.
  const visibility = Prisma.sql`
    AND (${viewer}::text IS NULL OR q."advisorId" IS NULL OR q."advisorId"=${viewer})
    AND (${filter}::text IS NULL OR q."advisorId"=${filter})
    AND (${mobile?.mine ?? null}::text IS NULL OR q."advisorId"=${mobile?.mine ?? null})
    AND (NOT ${!!mobile?.unassigned} OR q."advisorId" IS NULL)`;
  const signals=!mobile && typeof scope==="string" && channel==="messenger"
    ? await inboxSignals("MESSENGER").catch(()=>undefined):undefined;
  const priorities=JSON.stringify(Object.fromEntries(Array.from(signals??[],([id,value])=>[id,value.rank])));
  const [rows, replyCounts] = await Promise.all([
    prisma.$queryRaw<{
      id: string; name: string; preview: string; botEnabled: boolean; assignedAdvisorName: string | null;
      needsReply: boolean | null; lastActivityAt: Date; pendingSince: Date | null;
    }[]>`SELECT q."conversationId" as id,q."name",q."preview",q."botEnabled",q."needsReply",q."lastActivityAt",
        q."pendingSince",
        ${mobile ? Prisma.sql`CASE WHEN q."advisorId" = ${mobile.viewer} THEN 'Yo' ELSE u."name" END` : Prisma.sql`u."name"`} AS "assignedAdvisorName"
      FROM "SocialAdvisorQueue" q
      LEFT JOIN "User" u ON u.id = q."advisorId"
      WHERE q."channel"=${channel} ${visibility}
        AND (NOT ${pending} OR NOT q."botEnabled") AND q."name" ILIKE ${namePattern(keyword)}
        AND (NOT ${unanswered} OR q."needsReply" IS TRUE) ${firstContact}
      ORDER BY CASE WHEN ${unanswered && !mobile?.byActivity} THEN COALESCE(q."pendingSince", q."lastActivityAt") END ASC,
        CASE WHEN NOT ${unanswered} THEN COALESCE((${priorities}::jsonb ->> q."conversationId")::int,9) END ASC,
        q."lastActivityAt" DESC,q."conversationId" DESC LIMIT 31 OFFSET ${offset}`,
    mobile
      ? offset > 0 ? Promise.resolve<ReplyCounts>({ total: 0 }) :
        prisma.$queryRaw<{ total: number }[]>`
          SELECT COUNT(*)::int AS total FROM "SocialAdvisorQueue" q
          WHERE q."channel"=${channel} AND q."needsReply" IS TRUE
            AND q."name" ILIKE ${namePattern(keyword)} ${visibility}`
          .then(([count]): ReplyCounts => count)
      : countReplies(channel, keyword, viewer),
  ]);
  return {
    replyCounts,
    data: rows.slice(0,30).map(({ lastActivityAt, pendingSince, ...row }) => ({
      ...row, activityAt: lastActivityAt.getTime(),
      ...(signals?.has(row.id)?{brief:signals.get(row.id)}:{}),
      pendingSince: row.needsReply ? (pendingSince ?? lastActivityAt).getTime() : null,
    })),
    nextCursor: rows.length > 30 ? String(offset + 30) : null,
  };
}

export async function getLinkedTikTokChat(id?: string, viewer?: string) {
  if (typeof id !== "string" || !/^\d{1,32}$/.test(id)) return undefined;
  const row = await prisma.socialAdvisorQueue.findUnique({
    where: { channel_conversationId: { channel: "tiktok", conversationId: id },
      ...(viewer ? { OR: [{ advisorId: null }, { advisorId: viewer }] } : {}) },
    select: { conversationId: true, name: true, preview: true, botEnabled: true },
  });
  return row ? { id: row.conversationId, name: row.name, preview: row.preview, botEnabled: row.botEnabled } : undefined;
}

export async function markQueueHumanReply(id: string, message: SocialMessage, channel: SocialChannel = 'messenger') {
  const { lastReplyAt } = messengerTurn([message]);
  if (!lastReplyAt) return;
  const sentAt = new Date(lastReplyAt);
  // Only supersede older activity. An incoming message may have been saved
  // in the same millisecond while the acknowledgement was in flight.
  await prisma.$executeRaw`UPDATE "SocialAdvisorQueue" SET
    "botEnabled"=CASE WHEN ${channel}='messenger' THEN false ELSE "botEnabled" END, "needsReply"=false,
    "pendingSince"=NULL, "waitNeedsSync"=false,
    "preview"=${message.text || 'Archivo adjunto'}, "lastActivityAt"=${sentAt}
    WHERE "channel"=${channel} AND "conversationId"=${id} AND "lastActivityAt" < ${sentAt}`;
}

export async function queueDetails(ids:string[], channel: SocialChannel = 'messenger') {
  type Detail = { conversationId: string; name: string | null; pendingSince: Date | null;
    needsReply: boolean | null; lastActivityAt: Date; preview: string };
  if (!ids.length) return new Map<string, Detail>();
  const rows = await prisma.$queryRaw<Detail[]>`SELECT q."conversationId",u.name,q."pendingSince",
      q."needsReply", q."lastActivityAt", q."preview" FROM "SocialAdvisorQueue" q
    LEFT JOIN "User" u ON u.id=q."advisorId" WHERE q.channel=${channel} AND q."conversationId"=ANY(${ids}::text[])`;
  return new Map(rows.map(r=>[r.conversationId,r]));
}

// Live lists keep the provider's ordering and bot filters. Only the unanswered
// view is paginated from the local index, in oldest-wait order.
export async function socialListPage(
  channel: SocialChannel, conversations: SocialConversation[], nextCursor: string | null, keyword: string,
) {
  const [details, replyCounts] = await Promise.all([
    queueDetails(conversations.map(c => c.id), channel), countReplies(channel, keyword, null),
  ]);
  const data = conversations.filter(c => c.contactInboxes.some(i => i.channel === channel)).map(c => {
    const detail = details.get(c.id);
    const activity = socialPreview(c, channel);
    // The provider may show only a handover or a stale message while the
    // queue already knows the latest customer turn or a confirmed reply.
    if (detail && detail.needsReply != null &&
        (activity.needsReply == null || detail.lastActivityAt.getTime() > activity.activityAt)) {
      activity.needsReply = detail.needsReply;
      activity.activityAt = detail.lastActivityAt.getTime();
      activity.preview = detail.preview;
    }
    return {
      id: c.id, name: socialConversationDisplayName(c, channel), botEnabled: c.botEnabled,
      assignedAdvisorName: detail?.name || null, ...activity,
      pendingSince: activity.needsReply ? detail?.pendingSince?.getTime() ?? activity.pendingSince : null,
    };
  });
  return { data, nextCursor, replyCounts };
}

export async function transferQueueConversations(ids: string[], sourceId: string, advisorId: string) {
  const uniqueIds = [...new Set(ids)];
  return prisma.$transaction(async tx => {
    const target = await tx.user.findFirst({ where: { id: advisorId, role: "ASESOR" }, select: { id: true } });
    if (!target || advisorId === sourceId) throw new SocialInboxError("Selecciona otra asesora.", 400);
    const count = await tx.$executeRaw`UPDATE "SocialAdvisorQueue" SET "advisorId"=${advisorId}, "assignedAt"=now()
      WHERE "channel"='messenger' AND "advisorId"=${sourceId} AND "conversationId"=ANY(${uniqueIds}::text[])`;
    if (count !== uniqueIds.length) throw new SocialInboxError("La asignación cambió. Actualiza la bandeja.", 409);
    await assignOpenWork(tx, "MESSENGER", uniqueIds, advisorId);
    await tx.advisorTool.deleteMany({where:{kind:"desk-owner",channel:"messenger",conversationId:{in:uniqueIds}}});
    return count;
  });
}
