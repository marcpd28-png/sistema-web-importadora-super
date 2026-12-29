import { prisma } from "./prisma";
import { registerChatQuote } from "./chat-quote-registration";
import { documentFields, fetchQuotePDF, registered } from "./erp-quote-document";
import { sheetOrder, sheetPrefix } from "./astra-payment-sheet";
import { canReadPaymentSheet, verifyOrder, WebOrderConflict } from "./web-order-service";
import { webIdentity } from "./web-inbox";
import { lockWebChat, notifyWebChat } from "./web-chat";

export async function registerWebOrderQuote(session: string, number: string) {
  return prepareOrderDocument(webIdentity(session, "").conversationId, number, { session });
}

// A customer may trigger only the order that already has a payment sheet.
// The assigned adviser can also prepare an approved pickup while automation is off.
export async function prepareOrderDocument(
  conversationId: string,
  number: string,
  source: { session: string } | { agent: string },
) {
  const order = await prisma.order.findFirst({
    where: {
      orderNumber: number,
      isTest: false,
      astraSale: { channel: "WEB", requestErpQuote: true, conversationId },
    },
    include: { items: true, astraSale: { select: { shippingCents: true } } },
  });
  if (!order) return null;
  const id = "web-order-" + order.id;
  const existing = await prisma.quote.findUnique({ where: { id } });
  const automatic = "session" in source;
  if (!existing || (!automatic && existing.status === "ERROR")) {
    if (automatic) {
      if (!(await canReadPaymentSheet(source.session, number))) return null;
    } else {
      await prisma.$transaction(async (tx) => {
        const state = await lockWebChat(tx, conversationId);
        if (!state || state.botEnabled || state.assignedUserId !== source.agent)
          throw new WebOrderConflict("Toma el chat antes de preparar el documento.");
        const match = await sheetOrder(tx, conversationId, number);
        if (!match || match.orderId !== order.id)
          throw new WebOrderConflict("Revisa el pedido y confirma el costo de envío antes de cotizar.");
        await verifyOrder(tx, match.original, number, match.original.shippingCents);
      });
    }
  }
  const freight = order.astraSale?.shippingCents ?? 0;
  const lines = order.items.map((line) => ({
    code: line.code,
    name: line.name,
    quantity: line.quantity,
    priceCents: Math.round(Number(line.unitPrice) * 100),
    tier: line.tierLabel || "UNIDAD",
  }));
  if (
    !lines.length ||
    lines.some((l, i) => l.quantity * l.priceCents !== Math.round(Number(order.items[i].total) * 100)) ||
    lines.reduce((sum, l) => sum + l.quantity * l.priceCents, 0) + freight !==
      Math.round(Number(order.total) * 100)
  )
    throw new WebOrderConflict("El detalle del pedido cambió. Revisa sus importes.");
  const quote =
    existing && (automatic || existing.status !== "ERROR")
      ? existing
      : await registerChatQuote({
          id,
          lines,
          delivery: order.deliveryType ?? undefined,
          customer: {
            name: order.customerName,
            phone: order.customerPhone,
            email: order.customerEmail,
            address: order.customerAddress,
          },
          note:
            "Pedido web " +
            number +
            (order.customerAddress?.startsWith("Shalom · ")
              ? (freight ? ". Traslado del almacén a Shalom por separado S/ " + (freight / 100).toFixed(2) +
                  ". Total a Super S/ " + Number(order.total).toFixed(2) + "." : ". Traslado a Shalom sin costo.") +
                " El cliente paga el flete a Shalom al recoger."
              : freight
              ? ". El flete de S/ " +
                (freight / 100).toFixed(2) +
                " figura por separado. Total del pedido con envío S/ " +
                Number(order.total).toFixed(2) +
                "."
              : "."),
        });
  if (!automatic || !registered(quote)) return quote;
  const messageId = "astra-quote-" + order.id;
  const prior = await prisma.chatMessage.findUnique({
    where: { id: messageId },
    select: { id: true, status: true },
  });
  if (prior && prior.status !== "sent" && prior.status !== "read") return null;
  if (prior) return quote;
  const sheet = await prisma.chatMessage.findFirst({
    where: {
      id: sheetPrefix + order.id,
      conversationId,
      direction: "OUTBOUND",
      senderType: "BOT",
      status: { in: ["sent", "read"] },
    },
    select: { createdAt: true },
  });
  if (!sheet) return null;
  await fetchQuotePDF(quote.erpExternalId);
  const doc = documentFields(quote);
  const created = await prisma.$transaction(async (tx) => {
    await lockWebChat(tx, conversationId);
    if (
      !(await tx.astraSale.findFirst({
        where: {
          conversationId,
          orderId: order.id,
          paymentReportedAt: null,
          confirmedAt: null,
          order: { status: "PENDING", isTest: false },
        },
      }))
    )
      return null;
    const saved = await tx.chatMessage.createMany({
      skipDuplicates: true,
      data: [
        {
          id: messageId,
          externalMessageId: messageId,
          conversationId,
          senderType: "BOT",
          direction: "OUTBOUND",
          messageType: "DOCUMENT",
          status: "sent",
          ...doc,
          metadata: { ...doc.metadata, astra: true, orderNumber: number },
          createdAt: new Date(+sheet.createdAt - 1),
        },
      ],
    });
    return saved.count > 0;
  });
  if (created === null) return null;
  if (created) notifyWebChat(conversationId);
  return quote;
}
