import { proofFiles } from "./astra-collection";
import { prisma } from "./prisma";
import { realOrders } from "./order-scope";
import { ownsPaymentChat, paymentChannel, validPaymentProof } from "./advisor-payment";
import { quoteFields, registered, revisionQuoteId } from "./erp-quote-document";
import { advisorQuoteDraft } from "./web-advisor-quote";
import { salesChat } from "./astra-sales-links";
import { draftPacket, matchingProof, verifiedReference } from "./sale-whatsapp-draft";
import { webDisplayName } from "./web-contact";
import { chatOrderCode } from "./chat-order-code";
import type { Prisma } from "@prisma/client";

const paid: Prisma.OrderWhereInput = {
  ...realOrders, status: { in: ["PAID", "SHIPPED", "DELIVERED"] }, currencySymbol: "PEN",
  OR: [{ adminNotes: null }, { NOT: { adminNotes: { contains: "PRUEBA BC AUTORIZADA" } } }],
};

export function confirmedSales(now: Date): Prisma.AstraSaleWhereInput {
  return {
    order: { is: paid }, confirmedAt: { lte: now }, settlementKey: { not: null },
    channel: { in: paymentChannel.options }, paymentSource: { in: ["STAFF", "BANK"] },
  };
}

// Server-only. Never expose the underlying receipt or ERP identifiers to the browser.
export async function readConfirmedSale(id: string, now: Date, advisorId: string | null, db = prisma) {
  const where = confirmedSales(now);
  return db.$transaction(async tx => {
    const sale = await tx.astraSale.findFirst({
      where: { ...where, orderId: id },
      include: {
        proofs: { where: proofFiles, take: 21, orderBy: { receivedAt: "desc" } },
        handoff: { select: { kind: true, destination: true, closedAt: true } },
        order: { select: { orderNumber: true, customerName: true, customerPhone: true, deliveryType: true,
          customerAddress: true, total: true, paymentMethod: true,
          reviews: { where: { action: "PAYMENT_CONFIRMED", nextStatus: "PAID" }, orderBy: { createdAt: "desc" },
            take: 1, select: { note: true, actorId: true } } } },
      },
    });
    if (!sale?.confirmedAt || !sale.settlementKey) return null;
    const order = sale.order;
    const number = order.orderNumber;
    if (!number || !chatOrderCode.test(number) || !order.paymentMethod) return null;
    const channel = paymentChannel.parse(sale.channel);
    const chat = { channel, conversationId: sale.conversationId };
    if (advisorId !== null && (!advisorId || order.reviews[0]?.actorId !== advisorId ||
        !await ownsPaymentChat(tx, channel, chat.conversationId, advisorId))) return null;
    const draft = advisorQuoteDraft.safeParse(sale.advisorQuoteDraft).data;
    const quoteId = draft ? revisionQuoteId(chat, draft.version) :
      !sale.advisorQuoteDraft && channel === "WEB" ? "web-order-" + id : null;
    const quote = quoteId ? await tx.quote.findUnique({ where: { id: quoteId }, select: quoteFields }) : null;
    const proofs = sale.proofs.filter(p => p.channel === channel && p.conversationId === sale.conversationId);
    const ref = verifiedReference(sale.settlementKey, order.reviews[0]?.note || "", proofs);
    const match = sale.proofs.length > 20 ? null : matchingProof(proofs, sale.settlementKey, Math.round(Number(order.total) * 100));
    const proof = match && await validPaymentProof(tx, channel, chat.conversationId, id, match.id) ? match : null;
    let delivery = order.customerAddress || (order.deliveryType === "PICKUP" ? "Recojo en tienda" : "Coordinar envío");
    if (sale.handoff?.kind === "pickup_shipping")
      delivery = "Cambio a envío · " + (sale.handoff.destination || "Coordinar destino") +
        (sale.handoff.closedAt ? " · Flete aparte" : " · Falta cotizar");
    return draftPacket({ id, number, name: channel === "WEB" ? webDisplayName(order.customerName) : order.customerName, phone: order.customerPhone, delivery,
      total: order.total.toFixed(2), method: order.paymentMethod, operation: ref, channel: salesChat(chat).name,
      confirmedAt: sale.confirmedAt, quote: registered(quote) ? quote : null, proof });

  }, { isolationLevel: "RepeatableRead" });
}
