"use server";

import { getMessageCenterSession } from "@/lib/auth";
import { paymentChannel } from "@/lib/advisor-payment";
import { registered, revisionQuoteId } from "@/lib/erp-quote-document";
import { advisorReviewScope, reportedOrders } from "@/lib/payment-queues";
import { prisma } from "@/lib/prisma";
import { advisorQuoteDraft, advisorQuotePrice } from "@/lib/web-advisor-quote";

// Resolve a single receipt, even when the customer has several orders in one chat.
export async function readPaymentQuote(orderId: string, reviewing = false) {
  const actor = await getMessageCenterSession();
  if (!actor || typeof orderId !== "string" || !orderId || orderId.length > 200) return null;
  return prisma.$transaction(async tx => {
    const where = { ...reportedOrders, id: orderId };
    if (actor.role === "ASESOR" && !(await advisorReviewScope(tx, actor.userId, where)).length) return null;
    const order = await tx.order.findFirst({
      where, select: {
        total: true,
        items: { select: { code: true, name: true, tierLabel: true, quantity: true, total: true } },
        astraSale: { select: { channel: true, conversationId: true, advisorQuoteDraft: true } },
      },
    });
    const sale = order?.astraSale;
    const channel = paymentChannel.safeParse(sale?.channel).data;
    if (!order || !sale || !channel) return null;
    if (reviewing) {
      const lines = order.items.map(i => ({
        code: i.code, name: i.name, quantity: i.quantity, tier: i.tierLabel, cents: Math.round(Number(i.total) * 100),
      }));
      return { lines, documents: [], label: "Pedido original · Total S/ " + order.total.toFixed(2) };
    }
    const draft = advisorQuoteDraft.safeParse(sale.advisorQuoteDraft).data;
    const originalId = "web-order-" + orderId;
    const currentId = draft ? revisionQuoteId({ channel, conversationId: sale.conversationId }, draft.version)
      : channel === "WEB" ? originalId : null;
    const quotes = await tx.quote.findMany({
      where: { id: { in: [...(currentId ? [currentId] : []), ...(draft && channel === "WEB" ? [originalId] : [])] } },
      include: { items: { select: { code: true, name: true, tierLabel: true, quantity: true, total: true } } },
    });
    const current = quotes.find(q => q.id === currentId) ?? null;
    const issued = registered(current);
    const documents = quotes.flatMap(q => registered(q) ? [{ id: q.id, number: q.quoteNumber, original: q.id === originalId }] : []);
    if (issued || !draft) {
      const lines = (issued ? current.items : order.items).map(i => ({
        code: i.code, name: i.name, quantity: i.quantity, tier: i.tierLabel, cents: Math.round(Number(i.total) * 100),
      }));
      return { lines, documents, label: issued ? current.quoteNumber : "Productos del pedido · Sin PDF emitido" };
    }
    const products = await tx.product.findMany({
      where: { code: { in: draft.items.map(i => i.code) } },
      select: { code: true, name: true, unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
        boxPrice: true, unitsPerBox: true, stockUnits: true },
    });
    const catalog = new Map(products.map(p => [p.code, { ...p, unitPrice: Number(p.unitPrice),
      wholesalePrice: p.wholesalePrice === null ? null : Number(p.wholesalePrice),
      boxPrice: p.boxPrice === null ? null : Number(p.boxPrice) }]));
    const lines = draft.items.map(item => {
      const product = catalog.get(item.code);
      const price = advisorQuotePrice(item, product);
      return { code: item.code, name: product?.name ?? item.code, quantity: item.quantity,
        tier: item.mode === "box" ? "Caja" : "Unidad", cents: price ? price * item.quantity : null };
    });
    return { lines, documents, label: "Borrador · Precios actuales" };
  }, { isolationLevel: "RepeatableRead" });
}
