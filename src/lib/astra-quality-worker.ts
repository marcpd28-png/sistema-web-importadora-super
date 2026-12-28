import { prisma } from "./prisma";
import { detectLesson, learnable, lessonChannels } from "./astra-learning";
import { catalogPhotoCode } from "./telegram-product-image";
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
  await prisma.superBotCorrection.deleteMany({where:{channel:{in:lessonChannels},status:"PENDING",
    createdAt:{lt:new Date(now-30*day)}}});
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
}: Key, readOnly=false): Promise<QualityTurn[]> {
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
    if(!readOnly) await enqueue(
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
    if(!readOnly) await observeAdvisor(turns,conversationId).catch(()=>console.warn("[quality] Aprendizaje de Messenger pendiente"));
    return turns.map((t) => ({
      id: t.id,
      content: t.unverifiedAttachment ? "" : t.content,
      imageId: t.senderType==="CUSTOMER" && t.media?.kind==="image" ? t.media.id : undefined,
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
      messageType: true,
      mediaUrl: true,
      metadata: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 120,
  });
  return messages.reverse().map((t) => {
    const meta=t.metadata as {productCode?:unknown}|null;
    const agentCode=t.senderType!=="CUSTOMER" && t.messageType==="IMAGE"
      ? catalogPhotoCode(t.mediaUrl) || (typeof meta?.productCode==="string" ? meta.productCode : "") : "";
    const cards = (t.metadata as { webProducts?: unknown } | null)?.webProducts;
    const extra =
      t.senderType === "BOT" && Array.isArray(cards)
        ? cards.map((c) => c?.code + " " + c?.name + " por unidad").join(" ")
        : "";
    return {
      id: t.id,
      createdAt: t.createdAt,
      content: [t.content,extra,agentCode].filter(Boolean).join(" "),
      imageId:t.senderType==="CUSTOMER" && t.messageType==="IMAGE" && t.content!=="Sticker" &&
        (channel==="WHATSAPP" || /^shop:photo-[a-f0-9]{64}:0$/.test(t.id)) ? t.id : undefined,
      role:
        t.senderType === "CUSTOMER"
          ? "customer"
          : t.senderType === "BOT"
            ? "bot"
            : "agent",
    };
  });
}

export async function recordLesson(row:AstraQuality,turns:QualityTurn[],catalog:Set<string>,category?:string|null) {
  const candidate=detectLesson(turns,row.messageId,catalog,category);
  if (!candidate || !lessonChannels.includes("ASTRA_"+row.channel)) return;
  const {channel,conversationId,messageId}=row;
  if (candidate.imageId && await prisma.astraProof.findFirst({where:{channel,conversationId,messageId},select:{id:true}}))return;
  const id="lesson:"+row.id;
  const data={id,channel:"ASTRA_"+channel,conversationId,original:candidate.original,rule:candidate.reason,
    productCode:candidate.suggestion,preview:candidate.imageId,createdAt:row.receivedAt};
  const created=await prisma.superBotCorrection.createMany({data:[data],skipDuplicates:true});
  if (!created.count && candidate.suggestion) await prisma.superBotCorrection.updateMany({
    where:{id,status:"PENDING",productCode:null},data:{productCode:candidate.suggestion},
  });
}

// An owner can recover a missed case from a quality alert. No delivery,
// provider writes or changes to the alert itself.
export async function recoverLesson(id:string) {
  const row=await prisma.astraQuality.findUnique({where:{id}});
  if(!row || +row.receivedAt<Date.now()-30*day)return;
  const turns=await history(row,true);
  const codes=[...new Set(turns.flatMap(t=>tokens(t.content)))];
  const rows=await prisma.product.findMany({where:{code:{in:codes}},select:{code:true}});
  await recordLesson(row,turns,new Set(rows.map(r=>r.code.toUpperCase())),row.category);
  return prisma.superBotCorrection.findFirst({where:{id:"lesson:"+id,status:"PENDING",channel:"ASTRA_"+row.channel}});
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
    let dueAt =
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
    const customer=turns.find(t=>t.id===row.messageId && t.role==="customer");
    if (customer && (customer.imageId || learnable(customer.content))) {
      // Give the adviser time to correct a mismatch, without changing the
      // existing quality alerts. An unresolved question alone isn't a label.
      const followUp=+row.receivedAt+waitForReply;
      if (now<followUp && (!dueAt || +dueAt>followUp)) dueAt=new Date(followUp);
      if (now>=followUp || alert) await recordLesson(row,turns,catalog,alert?.category)
        .catch(()=>console.warn("[quality] Revisión de producto pendiente"));
    }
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
