import { prisma } from "./prisma";

// Link only recorded, successfully submitted price replies, deduplicated by chat.
// A conversation is not a unique individual across channels.
export async function salesAttention(channel: string, now = new Date()) {
  const from = new Date(+now - 86400000);
  const where = {
    ...(channel ? { channel } : {}),
    closedAt: null,
    OR: [{ kind: "carton" }, { sale: { order: { status: "PENDING" as const, isTest: false } } }],
  };
  const [open, tasks, quotes, reviews] = await Promise.all([
    prisma.astraHandoff.count({ where }),
    prisma.astraHandoff.findMany({
      where,
      take: 12,
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        channel: true,
        conversationId: true,
        kind: true,
        createdAt: true,
        sale: { select: { order: { select: { orderNumber: true } } } },
      },
    }),
    prisma.$queryRaw<
      {
        channel: string;
        conversationId: string;
        lastAt: Date;
        ordered: boolean;
        paid: boolean;
        assisted: boolean;
        step: string;
        follow: boolean;
      }[]
    >`
    WITH prices AS (
      SELECT channel,"conversationId","createdAt",CASE WHEN kind='select' THEN 'Elegir modelo' WHEN kind='ask' THEN 'Confirmar cantidad' WHEN payload->>'deliverySet'='true' THEN 'Confirmar pedido' ELSE 'Consultar entrega' END AS step FROM "AstraCheckout"
      WHERE "createdAt">=${from} AND (kind IN ('summary','select') OR (kind='ask' AND payload->>'quoted'='true')) AND status='accepted'
      UNION ALL
      SELECT d.channel,d."conversationId",d."createdAt",'Revisar oferta' FROM "AstraDispatch" d
      JOIN "AstraDraft" a USING(channel,"conversationId","messageId")
      WHERE d."createdAt">=${from} AND d.state IN ('accepted','sent') AND a.text LIKE '%S/%'
        AND jsonb_typeof(a.evidence->'products'->0)='object'
    ), chats AS (
      SELECT channel,"conversationId",min("createdAt") AS start,max("createdAt") AS latest,(array_agg(step ORDER BY "createdAt" DESC))[1] AS step
      FROM prices WHERE (${channel}='' OR channel=${channel}) GROUP BY 1,2
    )
    SELECT c.channel,c."conversationId", c.step,c.latest AS "lastAt", s.ordered,s.paid,s.assisted,
       (NOT s.ordered AND c.latest<${new Date(+now - 1800000)}
         AND NOT EXISTS(SELECT FROM "AstraDraft" d WHERE d.channel=c.channel AND d."conversationId"=c."conversationId" AND d."receivedAt">c.latest)
         AND NOT EXISTS(SELECT FROM "ChatMessage" m WHERE m."conversationId"=c."conversationId" AND m."createdAt">c.latest AND m."senderType" IN ('CUSTOMER','AGENT'))
         AND NOT EXISTS(SELECT FROM "SocialAdvisorQueue" q WHERE c.channel='MESSENGER' AND q.channel='messenger' AND q."conversationId"=c."conversationId" AND (NOT q."botEnabled" OR q."needsReply" OR q."lastActivityAt">c.latest + interval '2 minutes'))
         AND NOT EXISTS(SELECT FROM "Conversation" t WHERE c.channel<>'MESSENGER' AND t.id=c."conversationId" AND (t."assignedUserId" IS NOT NULL OR NOT t."botEnabled"))
         AND NOT EXISTS(SELECT FROM "AstraHandoff" h WHERE h.channel=c.channel AND h."conversationId"=c."conversationId" AND h."closedAt" IS NULL)
         AND NOT EXISTS(SELECT FROM "AstraCheckout" a WHERE a.channel=c.channel AND a."conversationId"=c."conversationId" AND a."createdAt">c.latest AND a.kind IN ('stop','carton','pay'))) AS follow
    FROM chats c CROSS JOIN LATERAL (
      SELECT count(*)>0 AS ordered, count(*) FILTER (WHERE a."confirmedAt" IS NOT NULL AND o.status IN ('PAID','SHIPPED','DELIVERED'))>0 AS paid,
        count(*) FILTER (WHERE a."hadAgent")>0 AS assisted
      FROM "AstraSale" a JOIN "Order" o ON a."orderId"=o.id
      WHERE a.channel=c.channel AND a."conversationId"=c."conversationId" AND a."createdAt">=c.start
        AND NOT o."isTest" AND coalesce(o."adminNotes",'') NOT LIKE '%PRUEBA BC AUTORIZADA%'
    ) s ORDER BY c.latest DESC`,
    prisma.astraDraft.count({
      where: { ...(channel ? { channel } : {}), receivedAt: { gte: from }, state: "review" },
    }),
  ]);
  return {
    open,
    tasks,
    reviews,
    quoted: quotes.length,
    orders: quotes.filter((q) => q.ordered).length,
    paid: quotes.filter((q) => q.paid).length,
    assisted: quotes.filter((q) => q.assisted).length,
    waiting: quotes.filter((q) => q.follow).length,
    follow: quotes.filter((q) => q.follow).slice(0, 8),
  };
}
