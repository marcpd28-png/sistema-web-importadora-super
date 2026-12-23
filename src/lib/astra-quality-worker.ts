import { prisma } from "./prisma";
import { observeAdvisor } from "./astra-coaching";
import { socialConversationHistory } from "./social-inbox-history";
import { messengerTurns } from "./astra-review";
import {
  assess,
  tokens,
  waitForReply,
  type QualityTurn,
} from "./astra-quality";
import type { AstraQuality } from "@prisma/client";

const day = 86400000;
type Key = Pick<
  AstraQuality,
  "channel" | "conversationId" | "messageId" | "receivedAt"
>;
async function enqueue(rows: Key[]) {
  if (rows.length)
    await prisma.astraQuality.createMany({
      skipDuplicates: true,
      data: rows.map((row) => ({
        ...row,
        dueAt: new Date(+row.receivedAt + 90000),
      })),
    });
}
let lastScan = 0;
async function discover(now: number) {
  const since = new Date(Math.max(now - day, lastScan - 300000));
  const rows = await prisma.$queryRaw<Key[]>`
    SELECT c.channel::text AS channel,c.id AS "conversationId",m.id AS "messageId",m."createdAt" AS "receivedAt"
    FROM "ChatMessage" m JOIN "Conversation" c ON m."conversationId"=c.id
    JOIN "ChatContact" cc ON cc.id=c."contactId"
    WHERE m."createdAt">=${since} AND c.channel IN ('WEB','WHATSAPP')
    AND m.direction='INBOUND' AND m."senderType"='CUSTOMER' AND m.status IS DISTINCT FROM 'deleted'
    AND COALESCE(cc."externalId",'') NOT LIKE 'SIMULATOR:%'
    UNION ALL
    SELECT channel,"conversationId","messageId","receivedAt" FROM "AstraDraft"
    WHERE channel='MESSENGER' AND "receivedAt">=${new Date(now - day)}
    AND NOT EXISTS (SELECT 1 FROM "AstraQuality" q WHERE q.channel='MESSENGER'
      AND q."conversationId"="AstraDraft"."conversationId" AND q."messageId"="AstraDraft"."messageId")`;
  await enqueue(rows);
  await prisma.astraQuality.deleteMany({
    where: { receivedAt: { lt: new Date(now - 30 * day) } },
  });
  await prisma.astraDraftCursor.upsert({
    where: { channel: "quality" },
    create: { channel: "quality", since: new Date(now) },
    update: { since: new Date(now) },
  });
  await prisma.astraAdvisorStep.deleteMany({where:{askedAt:{lt:new Date(now-30*day)}}});
  lastScan = now;
}

async function history({
  channel,
  conversationId,
  receivedAt,
}: Key): Promise<QualityTurn[]> {
  if (channel === "MESSENGER") {
    const page = await socialConversationHistory(
      "messenger",
      conversationId,
      null,
      true,
    );
    const botIds = new Set(
      page.data.filter((t) => t.authorName === "Super Bot").map((t) => t.id),
    );
    const turns = messengerTurns(page.data)
      .reverse()
      .filter((t) => !["deleted", "failed"].includes(t.status || ""));
    await enqueue(
      turns
        .filter(
          (t) => t.senderType === "CUSTOMER" && +t.createdAt > Date.now() - day,
        )
        .map((t) => ({
          channel,
          conversationId,
          messageId: t.id,
          receivedAt: t.createdAt,
        })),
    );
    await observeAdvisor(turns,conversationId).catch(()=>console.warn("[quality] Aprendizaje de Messenger pendiente"));
    return turns.map((t) => ({
      id: t.id,
      content: t.unverifiedAttachment ? "" : t.content,
      createdAt: t.createdAt,
      role:
        t.senderType === "CUSTOMER"
          ? "customer"
          : t.astraReply || botIds.has(t.id)
            ? "bot"
            : "agent",
    }));
  }
  const messages = await prisma.chatMessage.findMany({
    where: {
      conversationId,
      createdAt: { gte: new Date(+receivedAt - day) },
      OR: [
        { status: null },
        { status: { notIn: ["deleted", "failed", "pending"] } },
      ],
    },
    select: {
      id: true,
      content: true,
      createdAt: true,
      senderType: true,
      metadata: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 120,
  });
  return messages.reverse().map((t) => {
    const cards = (t.metadata as { webProducts?: unknown } | null)?.webProducts;
    const extra =
      t.senderType === "BOT" && Array.isArray(cards)
        ? cards.map((c) => c?.code + " " + c?.name + " por unidad").join(" ")
        : "";
    return {
      id: t.id,
      createdAt: t.createdAt,
      content: t.content + " " + extra,
      role:
        t.senderType === "CUSTOMER"
          ? "customer"
          : t.senderType === "BOT"
            ? "bot"
            : "agent",
    };
  });
}

async function inspect(batch: AstraQuality[], now: number) {
  const { channel, conversationId, receivedAt } = batch[0];
  const turns = await history(batch[0]);
  const codes = [...new Set(turns.flatMap((t) => tokens(t.content)))];
  const products = await prisma.product.findMany({
    where: { code: { in: codes } },
    select: { code: true },
  });
  const catalog = new Set(products.map((p) => p.code.toUpperCase()));
  const sale = await prisma.astraSale.findFirst({
    where: { channel, conversationId, createdAt: { gte: receivedAt } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  for (const row of batch) {
    const present = turns.some((t) => t.id === row.messageId);
    const result = assess(
      turns,
      row.messageId,
      catalog,
      now,
      !!sale && sale.createdAt >= row.receivedAt,
    );
    const dueAt =
      typeof result === "string"
        ? new Date(
            +row.receivedAt +
              (result === "wait"
                ? waitForReply
                : result === "inquiry"
                  ? 1800000
                  : 3600000),
          )
        : null;
    const alert = typeof result === "string" ? null : result;
    if(alert?.category==="sale"){
      const pending=await prisma.astraHandoff.findFirst({
        where:{channel,conversationId,closedAt:null,kind:{in:["carton","shipping","pickup_shipping"]}},
        orderBy:{createdAt:"desc"},select:{kind:true},
      });
      if(pending)alert.reason=pending.kind==="carton"
        ? "Cotización por cajón pendiente de una asesora. Revisa la cantidad y el modelo solicitados."
        : "Envío pendiente de cotización por una asesora. Comprueba el destino y el costo antes del cobro.";
    }
    await prisma.astraQuality.updateMany({
      where: { id: row.id, dueAt: row.dueAt },
      data: {
        checkedAt: present ? new Date(now) : null,
        dueAt,
        category: alert?.category,
        reason: alert?.reason,
        outcome: present ? null : "unavailable",
      },
    });
  }
}

// Independent of delivery. Bounded work and delayed retries on provider errors.
export async function qualityLoop() {
  const now = Date.now();
  if (now - lastScan >= 60000) await discover(now);
  for (const channel of ["WEB", "WHATSAPP", "MESSENGER"]) {
    const rows = await prisma.astraQuality.findMany({
      where: { channel, dueAt: { lte: new Date(now) } },
      orderBy: { dueAt: "desc" },
      take: 50,
    });
    const chats = new Set(rows.map((r) => r.conversationId));
    for (const id of [...chats].slice(0, channel === "MESSENGER" ? 3 : 12)) {
      const batch = rows.filter((r) => r.conversationId === id);
      try {
        await inspect(batch, now);
      } catch {
        console.error("[quality] Reintento", channel);
        await prisma.astraQuality.updateMany({
          where: {
            id: { in: batch.map((b) => b.id) },
            dueAt: { lte: new Date(now) },
          },
          data: { dueAt: new Date(now + 600000) },
        });
      }
    }
  }
}
