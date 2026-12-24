import {quotedOrder} from "./web-order";
import { chatOrderCode } from "./chat-order-code";
import {storePickup} from "./delivery-quote";
import { createHash } from "node:crypto";
import type { AstraReferral, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { storedWebOrder, webMoney } from "./web-order";
import { socialConversationHistory } from "./social-inbox-history";

export const paymentDetails = z.object({
  method: z.enum(["YAPE", "PLIN", "TRANSFERENCIA"]),
  reference: z.string().trim().toUpperCase().regex(/^(?=.*\d)[A-Z0-9-]{6,64}$/)
    .refine(s => s.replaceAll("-", "").length >= 6),
  amountCents: z.number().int().positive().safe(),
}).strict();
export type PaymentDetails = z.infer<typeof paymentDetails>;
export const staffPayment = paymentDetails.extend({
  method: z.enum(["YAPE", "PLIN", "BCP", "INTERBANK", "BBVA", "BANCO_NACION", "TRANSFERENCIA","DEPOSITO"]),
});
export class SettlementError extends Error {}
export const settlementEvent = paymentDetails.extend({
  receipt: z.string().regex(chatOrderCode),
  currency: z.literal("PEN"), status: z.literal("SETTLED"), direction: z.literal("CREDIT"),
  account: z.string().min(1).max(128), settledAt: z.string().datetime({ offset: true }),
}).strict();

export function operationKey(reference: string) {
  return createHash("sha256").update(reference.replaceAll("-", "")).digest("hex");
}

type Assistance = "agent" | "clear" | "unknown";
export async function messengerAssistance(ref: Pick<AstraReferral,"conversationId"|"outboundId"> & {from?:Date}): Promise<Assistance> {
  try {
    const page = await socialConversationHistory("messenger", ref.conversationId, null, true);
    const replies = page.data.filter(t => t.messageType === "outgoing" && !t.systemEvent && !t.sendError);
    if (replies.some(t => t.authorName !== "Astra" && (!ref.from || Date.parse(t.createdAt)>=+ref.from))) return "agent";
    if ((!ref.from && page.nextCursor) || !replies.some(t => t.id === ref.outboundId && !t.deletedAt)) return "unknown";
    return "clear";
  } catch {
    return "unknown";
  }
}

export function saleAttribution(webOffer: boolean, hadAgent: boolean, messenger: Assistance | undefined, manual: boolean) {
  if (hadAgent || messenger === "agent") return "ASSISTED";
  if (messenger === "unknown") return "UNVERIFIED";
  if (!webOffer && !messenger) return "DIRECT";
  return manual ? "ASTRA_REVIEWED" : "ASTRA_ONLY";
}

type Tx = Prisma.TransactionClient;
export const loadOrder = (tx: Tx, id: string) => tx.order.findUnique({ where: { id }, include: {
  astraSale: { include: { referral: true } },
} });
type LinkedOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

// The caller holds the order lock. Keep the unique bank reference, the paid
// state, attribution and the customer-visible update in one transaction.
export async function confirmSale(tx: Tx, order: LinkedOrder, details: z.infer<typeof staffPayment>,
  source: "BANK" | "STAFF", confirmedAt: Date, messenger?: Assistance, advisorId?: string) {
  const sale = order.astraSale;
  const cents = Math.round(Number(order.total) * 100);
  if (!sale || order.status !== "PENDING" || sale.confirmedAt || order.isTest || order.currencySymbol !== "PEN" ||
      order.adminNotes?.includes("PRUEBA BC AUTORIZADA") || !order.orderNumber ||
      confirmedAt.getTime() < order.createdAt.getTime() || confirmedAt.getTime() > Date.now() + 60000)
    throw new SettlementError("Este pedido no admite la confirmación.");
  if (details.amountCents !== cents) throw new SettlementError("El abono no coincide con el total del pedido.");
  const direct = sale.channel !== "WEB";
  const original = direct ? await tx.astraCheckout.findFirst({where:{id:sale.receiptId,
    channel:sale.channel,conversationId:sale.conversationId,kind:"pay"}}) : null;
  const state = !direct ? await lockWebChat(tx, sale.conversationId) :
    sale.channel === "WHATSAPP" ? await tx.conversation.findFirst({where:{id:sale.conversationId,channel:"WHATSAPP"}})
      : sale.channel === "MESSENGER" ? {assignedUserId:null} : null;
  const receipt = direct ? null : await tx.chatMessage.findFirst({ where: { id: sale.receiptId, conversationId: sale.conversationId,
    direction: "INBOUND", senderType: "CUSTOMER", conversation: { channel: "WEB" } } });
  const receiptOrder = storedWebOrder(direct ? original?.payload : receipt?.metadata);
  const quote = receiptOrder?.shippingPending ? await tx.astraHandoff.findUnique({where:{orderId:order.id}}) : null;
  const saved = quotedOrder(receiptOrder,quote);
  if (saved?.shippingPending || ((saved?.shalom || saved?.lima || quote) && sale.shippingCents!==saved?.shippingCents))
    throw new SettlementError("Falta la cotización del envío. No confirmes solo el subtotal.");
  if (!state || !saved || saved.number !== order.orderNumber || saved.totalCents !== cents ||
      receipt?.status === "deleted" || receipt?.status === "failed")
    throw new SettlementError("No se encontró el pedido original en el chat.");
  const agent = sale.channel === "MESSENGER" ? null : await tx.chatMessage.findFirst({ where: {
    ...(direct ? {createdAt:{gte:sale.createdAt}} : {}), conversationId: sale.conversationId, senderType: "AGENT",
    direction: "OUTBOUND", OR: [{ status: null }, { status: { not: "failed" } }] }, select: { id: true } });
  const assisted = sale.hadAgent || !!state.assignedUserId || !!agent;
  const attribution = saleAttribution(sale.webOffer, assisted, sale.referral || sale.channel==="MESSENGER" ? messenger ?? "unknown" : undefined,
    source === "STAFF");
  const settlementKey = operationKey(details.reference);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${settlementKey}, 1))`;
  if (await tx.astraSale.findUnique({ where: { settlementKey } }))
    throw new SettlementError("Esa operación ya se registró. Revisa el pedido antes de confirmar.");
  await tx.astraSale.update({ where: { orderId: order.id }, data: {
    settlementKey, attribution, confirmedAt, hadAgent: assisted, paymentSource: source,
  } });
  await tx.order.update({ where: { id: order.id }, data: { status: "PAID", paymentMethod: details.method } });
  if (sale.channel === "WEB" || sale.channel === "WHATSAPP") {
    await tx.$executeRaw`
      UPDATE "ChatContact" AS contact
      SET tags = array_append(array_remove(array_remove(contact.tags, 'Pago pendiente'), 'Compró'), 'Compró'),
        "updatedAt" = NOW()
      FROM "Conversation" AS chat
      WHERE chat.id = ${sale.conversationId} AND chat."contactId" = contact.id
    `;
  }
  const change=order.deliveryType==="PICKUP"&&await tx.astraHandoff.findFirst({where:{channel:sale.channel,conversationId:sale.conversationId,kind:"pickup_shipping",OR:[{orderId:sale.orderId},{orderId:null,closedAt:null}]}});
  await updateReceipt(tx, sale, "Pago confirmado por " + webMoney(cents, "S/") + " para tu pedido " +
    order.orderNumber + ". " + (saved.shalom ? "Pagaste los productos. El envío se paga a Shalom al recoger en " +
      saved.shalom.agency + ". Espera la confirmación del despacho." :
      saved.lima ? "Incluye el envío a " + saved.lima.district + ". Te avisaremos cuando salga tu pedido." :
      change ? "Coordina el envío y su costo con la asesora." :
      order.deliveryType === "PICKUP" ? (sale.channel === "WEB" ?
        "Recoge en " + storePickup.address + ". Espera el aviso de que está listo antes de ir.\n" + storePickup.map :
        "Falta coordinar el recojo.") : "Falta coordinar la entrega."), "paid", advisorId);
}

export async function updateReceipt(tx: Tx, sale: { orderId: string; conversationId: string; channel:string }, content: string, action: "paid" | "cancel", advisorId?: string) {
  const id = "shop-status-" + action + "-" + sale.orderId;
  if (sale.channel !== "WEB") {
    await tx.astraCheckout.create({data:{id,channel:sale.channel,conversationId:sale.conversationId,
      messageId:id,kind:action,payload:{content,orderId:sale.orderId,...(advisorId?{advisorId}:{})},status:"queued"}});
    return;
  }
  const createdAt = new Date();
  await tx.chatMessage.create({ data: { id, externalMessageId: id, conversationId: sale.conversationId, createdAt,
    senderType: "BOT", direction: "OUTBOUND", status: "sent", messageType: "TEXT", content } });
  await tx.conversation.updateMany({ where: { id: sale.conversationId, lastMessageAt: { lte: createdAt } },
    data: { lastMessageAt: createdAt } });
}

// Only the authenticated merchant connector calls this path.
export async function receiveSettlement(db: PrismaClient, event: z.infer<typeof settlementEvent>) {
  const input = settlementEvent.parse(event);
  const target = await db.order.findUnique({ where: { orderNumber: input.receipt },
    select: { id: true, astraSale: { select: { referral: true, conversationId: true } } } });
  if (!target?.astraSale) throw new SettlementError("Pedido sin vínculo.");
  const ref = target.astraSale.referral;
  const assistance = ref ? await messengerAssistance(ref) : undefined;
  const result = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${target.id} FOR UPDATE`;
    const order = await loadOrder(tx, target.id);
    if (!order || order.orderNumber !== input.receipt || order.isTest) throw new SettlementError("Pedido no válido.");
    if (order.astraSale?.settlementKey === operationKey(input.reference) &&
        ["PAID", "SHIPPED", "DELIVERED"].includes(order.status) && order.paymentMethod === input.method &&
        Math.round(Number(order.total) * 100) === input.amountCents) return "duplicate";
    await confirmSale(tx, order, input, "BANK", new Date(input.settledAt), assistance);
    return "applied";
  });
  if (result === "applied") notifyWebChat(target.astraSale.conversationId);
  return result;
}
