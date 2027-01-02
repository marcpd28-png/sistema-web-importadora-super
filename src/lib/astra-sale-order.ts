import { storePickup } from "./delivery-quote";
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { courierPickupLabel, limaAddress, shalomAddress, type WebOrder } from "./web-order";
import { catalogPortalUrl } from "./web-assistant-shortcuts";

const lifetime = 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

// The fragment is never a session credential. It grants no access to the
// originating chat, and preview crawlers cannot consume it by opening a URL.
export function catalogReferral(text: string) {
  const match = /https:\/\/tiendavirtualsuper\.com\/catalogo(?:\?buscar=[a-zA-Z0-9_%.-]+)?(?=\s|$)/.exec(text);
  if (!match) return;
  const token = randomBytes(24).toString("hex");
  const body = text.replace(match[0], match[0] + "#astra=" + token);
  if (body.length <= 1000) return { body, id: digest(token) };
}

async function claimReferral(tx: Prisma.TransactionClient, token?: string) {
  if (!token) return;
  const id = digest(token);
  // A forwarded or reused link must never attach two orders to one referral.
  await tx.$queryRaw`SELECT id FROM "AstraReferral" WHERE id = ${id} FOR UPDATE`;
  const ref = await tx.astraReferral.findUnique({ where: { id }, include: { sale: true } });
  if (!ref || ref.sale || Date.now() - ref.createdAt.getTime() > lifetime) return;
  const sent = await tx.astraDispatch.findUnique({ where: { channel_conversationId_messageId: {
    channel: "MESSENGER", conversationId: ref.conversationId, messageId: ref.messageId,
  } } });
  if (sent?.state === "accepted") return id;
}

export async function registerChatOrder(tx: Prisma.TransactionClient, conversationId: string, receiptId: string,
  order: WebOrder, createdAt: Date, referral?: string, dni?: string) {
  const chat = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId },
    select: { assignedUserId: true, contact: { select: { name: true, phone: true } } } });
  const previous = await tx.astraSale.findFirst({ where: { conversationId }, orderBy: { createdAt: "desc" } });
  const from = new Date(Math.max(+createdAt - lifetime, Number(previous?.createdAt ?? 0)));
  const agent = await tx.chatMessage.findFirst({ where: { conversationId, direction: "OUTBOUND",
    senderType: "AGENT", OR: [{ status: null }, { status: { not: "failed" } }] }, select: { id: true } });
  const offers = await tx.chatMessage.findMany({ where: { conversationId, direction: "OUTBOUND", senderType: "BOT",
    id: { startsWith: "astra-" }, status: { in: ["sent", "read"] }, messageType: "TEXT", createdAt: { gt: from, lte: createdAt },
    metadata: { path: ["astra"], equals: true } }, select: { content: true }, take: 60, orderBy: { createdAt: "desc" } });
  const webOffer = offers.some(({ content }) => content.includes(catalogPortalUrl) ||
    (!content.includes("de tu pedido P") && !content.includes("solicitud P") &&
     order.items.some(item => content.includes("(" + item.code + ")") && content.includes("S/"))));
  const referralId = await claimReferral(tx, referral);
  return createChatOrder(tx,order,{channel:"WEB",conversationId,receiptId,createdAt,referralId,webOffer,dni,
    hadAgent:!!agent || !!chat.assignedUserId,name:chat.contact.name || "Cliente web",phone:chat.contact.phone || ""});
}

export async function createChatOrder(tx:Prisma.TransactionClient,order:WebOrder,input:{
  channel:"WEB"|"WHATSAPP"|"MESSENGER"; conversationId:string; receiptId:string; createdAt:Date; referralId?:string;
  webOffer:boolean; hadAgent:boolean; name:string; phone:string; dni?:string;
}) {
  const {channel,conversationId,receiptId,createdAt,referralId,webOffer,hadAgent}=input;
  const advisorAtOrder = channel==="MESSENGER"
    ? (await tx.socialAdvisorQueue.findUnique({where:{channel_conversationId:{channel:"messenger",conversationId}},select:{advisorId:true}}))?.advisorId
    : (await tx.conversation.findFirst({where:{id:conversationId,channel},select:{assignedUserId:true}}))?.assignedUserId;
  return tx.order.create({ select: { id: true }, data: {
    orderNumber: order.number, status: "PENDING", currencySymbol: "PEN",
    customerName: order.lima?.recipient ?? order.shalom?.recipient ?? Array.from(input.name).slice(0,180).join(""),
    customerPhone: order.lima?.phone ?? order.shalom?.phone ?? input.phone,
    ...(order.shalom && input.dni && {customerDocumentType:"DNI",customerDocumentNumber:input.dni}),
    ...(order.lima ? {customerAddress:"Delivery · " + limaAddress(order.lima)}
      : order.pickupByCourier ? {customerAddress: courierPickupLabel + " · " + storePickup.address}
      : order.shalom ? {customerAddress: shalomAddress(order.shalom) + " · Flete al recoger"} : {}),
    deliveryType: order.delivery.toUpperCase(), total: (order.totalCents / 100).toFixed(2),
    createdAt, items: { create: order.items.map(line => ({
      code: line.code, name: Array.from(line.name).slice(0, 180).join(""), quantity: line.quantity,
      unitPrice: (line.priceCents / 100).toFixed(2), total: (line.lineCents / 100).toFixed(2),
      tierLabel: line.mode === "box" ? "CAJA x " + line.unitsPerBox : line.wholesale ? "MAYORISTA" : "UNIDAD",
    })) },
    astraSale: { create: { channel, conversationId, receiptId, createdAt, referralId, webOffer, requestErpQuote: channel === "WEB",
      advisorAtOrder, hadAgent, shippingCents: order.shippingCents } },
  } });
}
