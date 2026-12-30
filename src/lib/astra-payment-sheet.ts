import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { officialCardName, type PaymentCard } from "./payment-card";
import { policySchema, defaults } from "./astra-policy";
import { courierPickupLabel, quotedOrder, shalomTransferMessage, storedWebOrder, webMoney, type WebOrder } from "./web-order";
import { storePickup } from "./delivery-quote";
import { chatOrderPattern } from "./chat-order-code";

// This customer-approved JPEG lives outside public/ and the source tree.
// Pin its exact bytes so a different upload cannot redirect a payment.
export const sheetVersion = "9b24baa4aa4c08ec60f0de2300b2016010047a6dc870e0e9aa3371f973cb3b9a";
export const sheetPrefix = "astra-payment-";
export async function paymentJPEG() {
  // The standalone messaging worker does not run inside Next.js.
  const folder = process.env.NODE_ENV !== "production" && process.env.ASTRA_TEST_SHEET_DIR
    ? process.env.ASTRA_TEST_SHEET_DIR : "/home/IMPORTADORA-shared/astra-payments";
  if (!folder) return;
  try {
    const file = await readFile(path.join(folder, sheetVersion + ".jpeg"));
    if (file.length === 329857 && createHash("sha256").update(file).digest("hex") === sheetVersion) return file;
  } catch { /* A missing sheet must not prevent a customer from placing an order. */ }
}

export const officialCard: PaymentCard = { version: sheetVersion, name: officialCardName, filename: "QR-cuentas.jpg" };

export function paymentVersion(metadata: unknown) {
  const version = (metadata as { paymentSheet?: unknown } | null)?.paymentSheet;
  return typeof version === "string" && /^[a-f0-9]{64}$/.test(version) ? version : null;
}

// Archived cards remain available only for messages that already reference them.
export async function readPaymentCard(db: Tx, version: string, issued = false) {
  if (version === sheetVersion) {
    const jpeg = await paymentJPEG();
    return jpeg ? { ...officialCard, jpeg } : null;
  }
  const card = await db.paymentCard.findUnique({
    where: { version, ...(!issued && { archivedAt: null }) },
    select: { version: true, name: true, filename: true, jpeg: true },
  });
  return card && createHash("sha256").update(card.jpeg).digest("hex") === version ? card : null;
}

export function sheetCaption(order: WebOrder) {
  const amount = order.shalom ? "Pago a Super " + webMoney(order.totalCents, "S/") +
    (order.shalomTransfer ? "\n" + shalomTransferMessage(order) : "") +
    "\n🚚 Pagas el flete a Shalom al recoger en " + order.shalom.agency + "." :
    order.delivery === "pickup" ? "Total para recojo " + webMoney(order.totalCents, "S/") + "." :
    order.shippingPending !== false ? "Envío por confirmar. Espera el total final antes de pagar." :
    "Productos " + webMoney(order.subtotalCents,"S/") + " · Envío " + webMoney(order.shippingCents,"S/") + " · Total " + webMoney(order.totalCents,"S/") + ".";
  return "Pedido " + order.number + " · " + amount +
    "\nVerifica que el titular sea ORIGINAL J.J. S.A.C. antes de pagar por Yape, Plin o transferencia.";
}

export function webSheetCaption(order: WebOrder) {
  const caption = sheetCaption(order);
  if (order.delivery === "pickup") return caption + "\n" + (order.pickupByCourier ? courierPickupLabel + " en " : "Recojo en ") + storePickup.address + "\n" + storePickup.map;
  if (!order.lima || order.shippingPending) return caption;
  return caption + "\nEntrega en " + order.lima.district + ". " +
    (order.dispatchDay ? "Salida prevista para el " + order.dispatchDay + "." : "El pedido sale al día siguiente de confirmarlo.");
}

export function confirmation(text: string) {
  const match = new RegExp("^(?:s[ií][, ]+)?confirmo (?:mi |el )?pedido(?: ("+chatOrderPattern+"))?[.!]?$","i").exec(text.trim());
  if (match) return { number: match[1]?.toUpperCase() };
}

type Tx = Prisma.TransactionClient;
export async function sheetOrder(tx: Tx, conversationId: string, number: string) {
  const order = await tx.order.findUnique({ where: { orderNumber: number }, include: { astraSale: {include:{handoff:true}} } });
  const sale = order?.astraSale;
  if (!order || !sale || sale.conversationId !== conversationId || order.isTest ||
      order.adminNotes?.includes("PRUEBA BC AUTORIZADA") || order.status !== "PENDING" ||
      order.currencySymbol !== "PEN" || sale.confirmedAt || sale.settlementKey || sale.paymentReportedAt) return;
  const receipt = await tx.chatMessage.findFirst({ where: { id: sale.receiptId, conversationId,
    direction: "INBOUND", senderType: "CUSTOMER", conversation: { channel: "WEB" } },
    select: { status: true, metadata: true } });
  const original = quotedOrder(storedWebOrder(receipt?.metadata), sale.handoff);
  if ((original?.delivery==="delivery" && original.shippingPending!==false) || original?.items.some(i=>i.mode==="box")) return;
  if (!original || original.number !== number || original.totalCents !== Math.round(Number(order.total) * 100) ||
      original.delivery.toUpperCase() !== order.deliveryType || original.shippingCents !== sale.shippingCents ||
      receipt?.status === "deleted" || receipt?.status === "failed") return;
  return { original, id: sheetPrefix + order.id, orderId: order.id };
}

// Called with the WEB conversation locked. Payment images are transactional
// attachments and never enter a product gallery, prompt or public media URL.
export async function issuePaymentSheet(tx: Tx, conversationId: string, id: string, order: WebOrder, time: Date, version = sheetVersion) {
  if ((order.delivery==="delivery" && order.shippingPending!==false) || order.items.some(i=>i.mode==="box")) return;
  if (process.env.SUPER_BOT_LIVE_AI_ENABLED !== "true") return;
  const settings = await tx.storeSettings.findUnique({ where: { id: 1 }, select: { botMasterSwitch: true } });
  const channel = await tx.astraDeliveryChannel.findUnique({ where: { channel: "WEB" } });
  if (!settings?.botMasterSwitch || !channel?.enabledFrom || channel.enabledFrom > time) return;
  const revision = await tx.astraPolicy.findFirst({ where: { channel: "WEB" }, orderBy: { revision: "desc" } });
  const policy = revision ? policySchema.safeParse(revision.config).data : defaults;
  if (!policy?.enabled || !policy.images) return;
  const card = await readPaymentCard(tx, version);
  if (!card) return;
  // The original ERP document is inserted immediately before the payment image.
  const createdAt = new Date(Math.max(Date.now(), time.getTime() + 2));
  const result = await tx.chatMessage.createMany({ skipDuplicates: true, data: [{
    id, externalMessageId: id, conversationId, senderType: "BOT", direction: "OUTBOUND",
    messageType: "IMAGE", status: "sent", content: webSheetCaption(order),
    metadata: { astra: true, paymentSheet: card.version, paymentCardName: card.name, paymentFilename: card.filename, orderNumber: order.number },
    createdAt,
  }] });
  if (result.count) {
    await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: createdAt } });
    // Keep earlier unanswered requests and delivery quotes visible to staff.
    if (order.delivery === "pickup" || order.shalom || order.lima) await tx.conversation.updateMany({
      where: { id: conversationId, assignedUserId: null, botEnabled: true, unreadCount: { lte: 1 } },
      data: { status: "ESPERANDO_CLIENTE", unreadCount: 0 },
    });
  }
}
