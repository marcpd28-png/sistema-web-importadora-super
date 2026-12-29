import { getMessagingOwnerSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { realOrders } from "@/lib/order-scope";
import { paymentChannel, validPaymentProof } from "@/lib/advisor-payment";
import { privateHeaders, quoteFields, registered, revisionQuoteId } from "@/lib/erp-quote-document";
import { advisorQuoteDraft } from "@/lib/web-advisor-quote";
import { salesChat } from "@/lib/astra-sales-links";
import { draftPacket, matchingProof, verifiedReference } from "@/lib/sale-whatsapp-draft";
import { chatOrderCode } from "@/lib/chat-order-code";
import type { Prisma } from "@prisma/client";

const json = (body: unknown, status = 200) => Response.json(body, { headers: privateHeaders, status });
const paid: Prisma.OrderWhereInput = {
  ...realOrders, status: { in: ["PAID", "SHIPPED", "DELIVERED"] }, currencySymbol: "PEN",
  OR: [{ adminNotes: null }, { NOT: { adminNotes: { contains: "PRUEBA BC AUTORIZADA" } } }],
};

export async function GET(request: Request) {
  if (!(await getMessagingOwnerSession())) return json(null, 403);
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const now = new Date();
  const where: Prisma.AstraSaleWhereInput = {
    order: { is: paid }, confirmedAt: { lte: now }, settlementKey: { not: null },
    channel: { in: paymentChannel.options }, paymentSource: { in: ["STAFF", "BANK"] },
  };
  if (!id) {
    // Server time gives a clean cutover on installation, without historical sends.
    if (!params.has("since")) return json({ now: +now });
    const since = Number(params.get("since"));
    const after = params.get("after") || "";
    if (!Number.isSafeInteger(since) || since <= 0 || since > +now || after.length > 200) return json(null, 400);
    const rows = await prisma.astraSale.findMany({
      where: { ...where, OR: [{ confirmedAt: { gt: new Date(since) } },
        { confirmedAt: new Date(since), orderId: { gt: after } }] },
      select: { orderId: true, confirmedAt: true }, orderBy: [{ confirmedAt: "asc" }, { orderId: "asc" }], take: 50,
    });
    return json({ rows: rows.map(row => ({ id: row.orderId, at: row.confirmedAt!.getTime() })) });
  }
  if (id.length > 200) return json(null, 400);
  const packet = await prisma.$transaction(async tx => {
    const sale = await tx.astraSale.findFirst({
      where: { ...where, orderId: id },
      include: {
        proofs: { take: 21, orderBy: { receivedAt: "desc" } },
        handoff: { select: { kind: true, destination: true, closedAt: true } },
        order: { select: { orderNumber: true, customerName: true, customerPhone: true, deliveryType: true,
          customerAddress: true, total: true, paymentMethod: true,
          reviews: { where: { action: "PAYMENT_CONFIRMED", nextStatus: "PAID" }, orderBy: { createdAt: "desc" },
            take: 1, select: { note: true } } } },
      },
    });
    if (!sale?.confirmedAt || !sale.settlementKey) return null;
    const order = sale.order;
    const number = order.orderNumber;
    if (!number || !chatOrderCode.test(number) || !order.paymentMethod) return null;
    const channel = paymentChannel.parse(sale.channel);
    const chat = { channel, conversationId: sale.conversationId };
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
    return draftPacket({ id, number, name: order.customerName, phone: order.customerPhone, delivery,
      total: order.total.toFixed(2), method: order.paymentMethod, operation: ref, channel: salesChat(chat).name,
      confirmedAt: sale.confirmedAt, quote: registered(quote) ? quote : null, proof });
  }, { isolationLevel: "RepeatableRead" });
  return packet ? json(packet) : json(null, 404);
}
