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
import { courierPickupLabel, limaAddress, quotedOrder, shalomAddress, storedWebOrder } from "./web-order";
import { storePickup } from "./delivery-quote";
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
  return (await confirmedDispatch(id, now, advisorId, db))?.packet ?? null;
}

// The worker needs the matched source. Never serialize this internal result into a route.
export async function confirmedDispatch(id: string, now: Date, advisorId: string | null, db = prisma) {
  const where = confirmedSales(now);
  return db.$transaction(async tx => {
    const sale = await tx.astraSale.findFirst({
      where: { ...where, orderId: id },
      include: {
        proofs: { where: proofFiles, take: 21, orderBy: { receivedAt: "desc" } },
        handoff: { select: { kind: true, destination: true, closedAt: true, shippingCents: true } },
        order: { select: { orderNumber: true, customerName: true, customerPhone: true, deliveryType: true,
          customerEmail: true, customerDocumentType: true, customerDocumentNumber: true,
          customerAddress: true, total: true, paymentMethod: true,
          items: { select: { code: true, name: true, quantity: true, tierLabel: true }, orderBy: { id: "asc" } },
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
    // Only the original checkout for this sale may supply dispatch instructions.
    // A conversation can contain several orders, with different recipients.
    const receipt = channel === "WEB" ? await tx.chatMessage.findFirst({
      where: { id: sale.receiptId, conversationId: chat.conversationId, conversation: { channel },
        direction: "INBOUND", senderType: "CUSTOMER", OR: [{ status: null }, { status: { notIn: ["deleted", "failed"] } }] },
      select: { metadata: true, conversation: { select: { webInboxPhone: true,
        contact: { select: { name: true, phone: true } } } } },
    }) : null;
    const original = channel === "WEB" ? receipt?.metadata : (await tx.astraCheckout.findFirst({
      where: { ...chat, id: sale.receiptId, kind: "pay" }, select: { payload: true },
    }))?.payload;
    const handoff = sale.handoff;
    const saved = quotedOrder(storedWebOrder(original), handoff?.kind === "shipping" ? handoff : null);
    const details = saved?.number === number && saved.totalCents === Math.round(Number(order.total) * 100)
      && saved.delivery.toUpperCase() === order.deliveryType ? saved : undefined;
    const change = handoff?.kind === "pickup_shipping";
    const pickup = order.deliveryType === "PICKUP" && !change;
    const address = order.customerAddress?.trim();
    const courier = address?.startsWith(courierPickupLabel) || details?.pickupByCourier;
    const shalom = address?.startsWith("Shalom · ") || (!address && !!details?.shalom);
    const destination = handoff?.destination?.trim();
    const receiptAddress = details?.lima ? "Delivery · " + limaAddress(details.lima) :
      details?.shalom ? shalomAddress(details.shalom) + " · Flete al recoger" : null;
    // When switching from pickup, the store is never the shipping destination.
    const shippingAddress = change && (address?.startsWith(courierPickupLabel) || address === storePickup.address)
      ? null : address || receiptAddress;
    const delivery = pickup ? address || (courier ? courierPickupLabel : "Recojo en tienda") :
      (change ? "Cambio a envío · " : "") + (shippingAddress || destination || "Coordinar envío");
    let freight: string | undefined;
    if (change) {
      freight = handoff.closedAt && handoff.shippingCents != null
        ? "Flete aparte · S/ " + (handoff.shippingCents / 100).toFixed(2) + " (fuera del pago del pedido)"
        : "Flete aparte · Falta cotizar";
    } else if (!pickup && sale.shippingCents > 0) {
      freight = (shalom ? "Traslado a Shalom" : "Envío") + " incluido · S/ " + (sale.shippingCents / 100).toFixed(2);
    }
    if (shalom && !delivery.includes("Flete al recoger"))
      freight = [freight, "El cliente paga el flete a Shalom al recoger"].filter(Boolean).join(" · ");
    const phone = order.customerPhone || details?.lima?.phone || details?.shalom?.phone || "";
    const contact = receipt?.conversation?.contact;
    const webContact = (details?.lima || details?.shalom) && contact?.phone && contact.phone === receipt?.conversation.webInboxPhone
      ? { name: webDisplayName(contact.name), phone: contact.phone } : undefined;
    const packet = draftPacket({ id, number, name: channel === "WEB" ? webDisplayName(order.customerName) : order.customerName,
      phone, delivery, webContact, email: order.customerEmail, documentNumber: order.customerDocumentNumber,
      documentType: order.customerDocumentType, items: order.items, note: details?.note, recipient: !!(details?.lima || details?.shalom),
      dispatchDay: !change ? details?.dispatchDay : undefined,
      addressPending: !pickup && !shippingAddress, freight,
      total: order.total.toFixed(2), method: order.paymentMethod, operation: ref, channel: salesChat(chat).name,
      confirmedAt: sale.confirmedAt, quote: registered(quote) ? quote : null, proof });
    return { packet, proof, confirmedAt: sale.confirmedAt };

  }, { isolationLevel: "RepeatableRead" });
}
