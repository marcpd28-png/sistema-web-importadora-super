import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { issuePaymentSheet, sheetCaption, sheetPrefix } from "./astra-payment-sheet";
import { currentPolicy } from "./astra-policy-store";
import { readSalesThread, uploadSheet, sendSalesAnswer, salesKey } from "./astra-sales-provider";
import { verifyOrder, WebOrderConflict } from "./web-order-service";
import { storedWebOrder, webMoney } from "./web-order";
import type { AstraChannel } from "./astra-policy";

type Tx = Prisma.TransactionClient;
export type ChatKey = { channel: AstraChannel; conversationId: string };
type Actor = { userId: string; role: string };

async function ownerOf(tx: Tx, chat: ChatKey, actor: Actor) {
  const { channel, conversationId } = chat;
  const owner =
    channel === "MESSENGER"
      ? (
          await tx.socialAdvisorQueue.findUnique({
            where: { channel_conversationId: { channel: "messenger", conversationId } },
          })
        )?.advisorId
      : (await tx.conversation.findFirst({ where: { id: conversationId, channel } }))?.assignedUserId;
  if (actor.role !== "ADMIN" && (actor.role !== "ASESOR" || owner !== actor.userId))
    throw new WebOrderConflict("Este chat no está asignado a tu cuenta.");
  return owner ?? null;
}
export async function pendingQuote(chat: ChatKey, actor: Actor) {
  const row = await prisma.astraHandoff.findFirst({
    where: { ...chat, closedAt: null, OR: [{ kind: {in:["carton","technical"]} }, {kind:"pickup_shipping",OR:[{orderId:null},{sale:{order:{status:"PAID"}}}]}, { sale: { order: { status: "PENDING" } } }] },
    orderBy: { createdAt: "asc" },
    include: {
      sale: { select: { paymentReportedAt: true, order: { select: { orderNumber: true, total: true } } } },
    },
  });
  if (!row) return null;
  await ownerOf(prisma, chat, actor);
  return {
    id: row.id,
    kind: row.kind,
    destination: row.destination,
    number: row.sale?.order.orderNumber,
    reported: !!row.sale?.paymentReportedAt,
    subtotal: row.sale ? Math.round(Number(row.sale.order.total) * 100) : undefined,
  };
}

export async function completeQuote(
  chat: ChatKey,
  actor: Actor,
  id: string,
  cents?: number,
  io = { read: readSalesThread, send: sendSalesAnswer, upload: uploadSheet },
) {
  const { channel, conversationId } = chat;
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.astraHandoff.findFirst({ where: { ...chat, id, closedAt: null } });
    const closedAt = new Date();
    const conflict = new WebOrderConflict("La solicitud ya fue atendida o cambió. Actualiza el chat.");
    if (!row) throw conflict;
    if (row.orderId) await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${row.orderId} FOR UPDATE`;
    if (channel === "WEB") await lockWebChat(tx, conversationId);
    const assignedUserId = await ownerOf(tx, chat, actor);
    if (
      row.kind === "shipping" || row.kind==="pickup_shipping"
        ? !Number.isSafeInteger(cents) || cents! < 0 || cents! > 9999999
        : cents !== undefined
    )
      throw new WebOrderConflict("Revisa el importe del envío en soles.");
    const updated = await tx.astraHandoff.updateMany({
      where: { id, closedAt: null },
      data: { shippingCents: cents, closedAt, quotedBy: actor.userId },
    });
    if (!updated.count) throw conflict;
    if(row.kind==="pickup_shipping"){
      if(row.orderId&&!await tx.astraSale.findFirst({where:{...chat,orderId:row.orderId,order:{isTest:false,deliveryType:"PICKUP",status:{in:["PENDING","PAID"]}}}}))throw conflict;
      await tx.advisorTool.deleteMany({where:{id:row.id,kind:"reminder",...chat}});
      return "pickup_shipping" as const;
    }
    if (row.kind === "carton" && !row.orderId) return;
    if (row.kind === "technical" && !row.orderId) return "technical" as const;
    if (!row.orderId || cents === undefined) throw conflict;
    const sale = await tx.astraSale.findFirst({
      where: { ...chat, orderId: row.orderId },
      include: { order: true },
    });
    if (
      !sale ||
      sale.confirmedAt ||
      sale.order.status !== "PENDING" ||
      sale.order.deliveryType !== "DELIVERY" ||
      sale.order.currencySymbol !== "PEN" ||
      sale.order.isTest ||
      sale.settlementKey
    )
      throw conflict;
    const original =
      channel === "WEB"
        ? (
            await tx.chatMessage.findFirst({
              where: {
                id: sale.receiptId,
                conversationId,
                direction: "INBOUND",
                senderType: "CUSTOMER",
                OR: [{ status: null }, { status: { notIn: ["deleted", "failed"] } }],
              },
            })
          )?.metadata
        : (await tx.astraCheckout.findFirst({ where: { id: sale.receiptId, ...chat, kind: "pay" } }))?.payload;
    const saved = storedWebOrder(original);
    if (
      !saved?.shippingPending ||
      saved.number !== sale.order.orderNumber ||
      saved.delivery !== "delivery" ||
      saved.subtotalCents !== Math.round(Number(sale.order.total) * 100) ||
      saved.items.some((i) => i.mode === "box")
    )
      throw conflict;
    const order = await verifyOrder(
      tx,
      { ...saved, totalCents: saved.subtotalCents + cents },
      saved.number,
      cents,
    );
    await tx.order.update({
      where: { id: sale.orderId },
      data: { total: (order.totalCents / 100).toFixed(2) },
    });
    await tx.astraSale.update({
      where: { orderId: sale.orderId },
      data: { shippingCents: cents, hadAgent: true },
    });
    const reported = !!sale.paymentReportedAt;
    const sheet = sheetPrefix + sale.orderId;
    if (!reported && channel === "WEB") await issuePaymentSheet(tx, conversationId, sheet, order, closedAt);
    const shown = channel === "WEB" && !!(await tx.chatMessage.findUnique({ where: { id: sheet } }));
    return { order, assignedUserId, shown, reported, orderId: sale.orderId };
  });
  if (!result) return "Solicitud de cajón atendida.";
  if (result==="pickup_shipping") return "Flete registrado por separado · "+webMoney(cents!,"S/")+". Sin cambios en el pedido ni cobros. Comunícalo al cliente en este chat.";
  if (result==="technical") return "Consulta técnica atendida.";
  const { order, assignedUserId, reported, orderId } = result;
  const label = "Total con envío " + webMoney(order.totalCents, "S/") + ". ";
  if (reported) return label + "Ya hay un aviso de pago. Verifica el abono sin volver a cobrar.";
  let shown = result.shown;
  if (channel === "WEB") notifyWebChat(conversationId);
  else {
    try {
      const policy = await currentPolicy(channel);
      const settings = await prisma.storeSettings.findUnique({ where: { id: 1 } });
      const active = await prisma.astraDeliveryChannel.findUnique({ where: { channel: salesKey(channel) } });
      if (
        active?.enabledFrom &&
        policy.config.enabled &&
        policy.config.images &&
        settings?.botMasterSwitch &&
        process.env.SUPER_BOT_LIVE_AI_ENABLED === "true"
      ) {
        const file = await io.upload(channel);
        const thread = await io.read({ channel, conversationId });
        const sale = await prisma.astraSale.findFirst({
          where: { orderId, ...chat, confirmedAt: null, paymentReportedAt: null, order: { status: "PENDING" } },
        });
        if (thread && sale && assignedUserId === (await ownerOf(prisma, chat, actor))) {
          shown = !!(await io.send(
            thread,
            sheetCaption(order) + "\nEnvía tu comprobante por aquí para verificar el abono.",
            "shop-status-quote-" + orderId,
            file,
            fetch,
            { assignedUserId },
          ));
        }
      }
    } catch {
      /* A provider timeout must never trigger an automatic second collection request. */
    }
  }
  return (
    label +
    (shown
      ? "Ficha de pago enviada."
      : "Cotización guardada. Revisa el chat antes de enviar la ficha manualmente.")
  );
}
