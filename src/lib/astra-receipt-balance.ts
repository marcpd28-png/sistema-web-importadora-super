import { prisma } from "./prisma";
import { operationKey } from "./astra-settlement";
import { proofFiles, receiptKey } from "./astra-collection";
import { incompleteAction, managedAction } from "./managed-orders";
import { realOrders } from "./order-scope";
import { receiptBalance } from "./payment-balance";
import { paymentEvidence } from "./payment-evidence";
import { fieldsSchema } from "./receipt-fields";
import { webMoney } from "./web-order";

// Compare only the customer's own evidence with the final persisted total.
// This never records a payment or authorizes fulfillment.
export async function receiptNotice(orderId: string, channel: string, conversationId: string) {
  const sale = await prisma.astraSale.findFirst({
    where: {
      orderId, channel, conversationId, confirmedAt: null, settlementKey: null, paymentReportedAt: { not: null },
      order: { ...realOrders, status: "PENDING", currencySymbol: "PEN",
        reviews: { none: { action: { in: [managedAction, incompleteAction] } } } },
    },
    select: {
      reportedMethod:true, order: { select: { orderNumber: true, total: true } },
      handoff: { select: { kind: true, shippingCents: true } },
      proofs: { where: proofFiles, orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
        select: { id: true, detectedMethod: true, messageId: true, channel: true, conversationId: true, receivedAt: true, receiptDetails: true } },
    },
  });
  if (!sale?.order.orderNumber || (sale.handoff?.kind === "shipping" && sale.handoff.shippingCents == null)) return;
  if (paymentEvidence(sale).key === "conflict") return;
  const { proofs, order } = sale;
  const latest = proofs[0];
  if (!latest || proofs.some(p => p.channel !== channel || p.conversationId !== conversationId)) return;
  const total = Math.round(Number(order.total) * 100);
  const balance = receiptBalance(total, proofs);
  if (!Number.isSafeInteger(total) || total <= 0 || !balance || balance.review) return;
  const keys = proofs.flatMap(p => {
    const operation = fieldsSchema.parse(p.receiptDetails).operation;
    return operation ? [operationKey(operation)] : [];
  });
  if (keys.length && await prisma.astraSale.findFirst({
    where: { settlementKey: { in: keys } }, select: { orderId: true },
  })) return;
  const money = (cents: number) => webMoney(cents, "S/");
  const partial = balance.differenceCents > 0;
  const intro = "¡Gracias! 😊 Pedido " + order.orderNumber + "\n";
  const content = partial
    ? intro + (balance.repeated ? "Conté cada operación una sola vez. " : "") +
      "Según tus comprobantes, llevas " + money(balance.detectedCents) + " de " + money(total) +
      ".\n💳 Faltan " + money(balance.differenceCents) + ". Si ya completaste el pago, solo envíame el otro comprobante por aquí. 📎"
    : intro + "Tus comprobantes suman " + money(balance.detectedCents) + " y cubren el total de " + money(total) +
      ". El equipo verificará el abono. No repitas el pago.";
  return { latest, partial, content, total, count: proofs.length };
}

// The scanner and the channel acknowledgement can finish in either order.
export async function publishReceiptNotice(orderId: string, channel: string, conversationId: string) {
  const notice = await receiptNotice(orderId, channel, conversationId);
  if (!notice || (!notice.partial && notice.count === 1)) return;
  const { latest, content, partial, total } = notice;
  if (Date.now() - +latest.receivedAt > 600000) return;
  if (channel === "WEB") {
    const photo = /^shop:(photo-[a-f0-9]{64}):0$/.exec(latest.messageId);
    if (!photo || !await prisma.chatMessage.findFirst({
      where: { conversationId, id: "astra-proof-" + photo[1], senderType: "BOT", direction: "OUTBOUND",
        status: { in: ["sent", "read"] }, metadata: { path: ["proofOrderId"], equals: orderId } },
      select: { id: true },
    })) return;
    const id = "astra-balance-" + latest.id;
    await prisma.chatMessage.createMany({ skipDuplicates: true, data: [{
      id, externalMessageId: id, conversationId, direction: "OUTBOUND", senderType: "BOT",
      messageType: "TEXT", status: "sent", content, metadata: { astra: true, balanceOrderId: orderId, partial, total },
    }] });
  } else if (channel === "MESSENGER" || channel === "WHATSAPP") {
    const ack = await prisma.astraCheckout.findFirst({
      where: { channel, conversationId, messageId: latest.messageId, kind: "notice", status: "accepted" },
      select: { outgoingId: true },
    });
    if (!ack?.outgoingId) return;
    const id = "shop-status-balance-" + receiptKey(orderId, latest.id);
    await prisma.astraCheckout.createMany({ skipDuplicates: true, data: [{
      id, messageId: id, channel, conversationId, kind: "balance", status: "queued",
      payload: { orderId, content, proofId: latest.id, ackId: ack.outgoingId },
    }] });
  }
}
