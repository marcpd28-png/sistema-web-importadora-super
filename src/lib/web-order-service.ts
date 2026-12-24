import {salesGuard} from "./astra-eligibility";
import {webHandoff} from "./astra-handoff";
import { createHash } from "node:crypto";
import type { Prisma, ShopAssistantLog } from "@prisma/client";
import { prisma } from "./prisma";
import { buildSellableProductWhere } from "./store-shared";
import { getPublicProductName } from "./product-name";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { syncWebTurn, webIdentity } from "./web-inbox";
import { registerChatOrder } from "./astra-sale-order";
import { confirmation, issuePaymentSheet, sheetOrder, sheetPrefix, sheetVersion } from "./astra-payment-sheet";
import { recentOrders } from "./astra-payment-review";
import {
  orderUnitPrice, storedWebOrder, webDeliveryCents, webOrderText,
  type WebOrder, type WebOrderInput,
} from "./web-order";

export class WebOrderConflict extends Error {}

export async function verifyOrder(tx: Prisma.TransactionClient, input: Pick<WebOrderInput, "delivery" | "note" | "items" | "totalCents">, number: string, approvedFreight?: number): Promise<WebOrder> {
  const codes = [...new Set(input.items.map(item => item.code))];
  const rows = await tx.product.findMany({
    where: { AND: [buildSellableProductWhere(), salesGuard, { code: { in: codes } }] },
    select: {
      code: true, name: true, stockUnits: true, unitsPerBox: true, boxPrice: true,
      unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
    },
  });
  const byCode = new Map(rows.map(row => [row.code, row]));
  const remaining = new Map(rows.map(row => [row.code, row.stockUnits]));
  const items = input.items.map(line => {
    const product = byCode.get(line.code);
    if (!product) throw new WebOrderConflict("El producto " + line.code + " ya no está disponible.");
    const box = line.mode === "box";
    const unitsPerBox = box ? product.unitsPerBox : null;
    if (line.unitsPerBox !== unitsPerBox || (box && (!unitsPerBox || !product.boxPrice))) {
      throw new WebOrderConflict("Revisa la presentación de " + line.code + ".");
    }
    const available = (remaining.get(line.code) ?? 0) - line.quantity * (unitsPerBox ?? 1);
    if (available < 0) throw new WebOrderConflict("Stock insuficiente para " + line.code + ". Revisa las cantidades.");
    remaining.set(line.code, available);
    const price = orderUnitPrice({
      mode: line.mode, quantity: line.quantity,
      unitPrice: Number(product.unitPrice), wholesaleMinQty: product.wholesaleMinQty,
      wholesalePrice: product.wholesalePrice === null ? null : Number(product.wholesalePrice),
      boxPrice: product.boxPrice === null ? null : Number(product.boxPrice),
    });
    const priceCents = Math.round(price * 100);
    if (priceCents <= 0 || priceCents !== line.priceCents) {
      throw new WebOrderConflict("Cambió el precio de " + line.code + ". Revisa el nuevo total.");
    }
    return {
      ...line, name: getPublicProductName(product.name), unitsPerBox, priceCents,
      unitCents: Math.round(Number(product.unitPrice)*100),
      ...(Number(product.wholesalePrice)>0 ? {wholesaleCents: Math.round(Number(product.wholesalePrice)*100), wholesaleMin:product.wholesaleMinQty} : {}),
      wholesale: !box && Number(product.wholesalePrice)>0 && line.quantity >= product.wholesaleMinQty,
      lineCents: line.quantity * priceCents,
    };
  });
  const subtotalCents = items.reduce((sum, line) => sum + line.lineCents, 0);
  const shippingCents = input.delivery === "delivery" ? (approvedFreight ?? webDeliveryCents) : 0;
  const totalCents = subtotalCents + shippingCents;
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0 || totalCents > 999999999999)
    throw new WebOrderConflict("Revisa el importe del pedido.");
  if (totalCents !== input.totalCents) throw new WebOrderConflict("Revisa el total actualizado del pedido.");
  const store = await tx.storeSettings.findUnique({ where: { id: 1 }, select: { currencySymbol: true } });
  if (store?.currencySymbol && !["S/", "S/.", "PEN"].includes(store.currencySymbol.trim()))
    throw new WebOrderConflict("Verifica la moneda del pedido con la tienda.");
  return {
    number, currency: store?.currencySymbol || "S/", items, delivery: input.delivery, note: input.note,
    ...(input.delivery === "delivery" ? {shippingPending: approvedFreight===undefined} : {}),
    subtotalCents, shippingCents, totalCents,
  };
}

function orderMessage(row: Pick<ShopAssistantLog, "id" | "userMessage" | "createdAt">, webOrder: WebOrder) {
  return { id: row.id + ":user", role: "user" as const, text: row.userMessage, createdAt: row.createdAt, webOrder };
}

export async function submitWebOrder(input: WebOrderInput) {
  const { sessionId, requestId } = input;
  const { conversationId, code } = webIdentity(sessionId, "");
  const digest = createHash("sha256").update(conversationId + ":" + requestId).digest("hex");
  const id = "order-" + digest;
  const fingerprint = createHash("sha256").update(JSON.stringify({ ...input, referral: undefined })).digest("hex");
  const result = await prisma.$transaction(async tx => {
    // Same lock order as customer turns, including a first-ever message.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
    const state = await lockWebChat(tx, conversationId);
    const prior = await tx.shopAssistantLog.findUnique({ where: { id } });
    if (prior) {
      const stored = storedWebOrder(prior.replyPayload);
      const payload = prior.replyPayload as { fingerprint?: string } | null;
      if (prior.sessionId !== sessionId || !stored || payload?.fingerprint !== fingerprint) {
        throw new WebOrderConflict("Este envío ya fue procesado. Revisa el historial del chat.");
      }
      return { chatCode: code, message: orderMessage(prior, stored) };
    }
    if(input.items.some(i=>i.mode==="box")) throw new WebOrderConflict("Para cotizar por cajón, escribe a la asesora en este chat.");
    const webOrder = await verifyOrder(tx, input, "P-" + digest.slice(0, 10).toUpperCase());
    // A request for confirmation belongs to the chat. It neither reserves
    // inventory nor creates a charge or a paid sale.
    const row = await tx.shopAssistantLog.create({ data: {
      id, sessionId, intent: "web-order", userMessage: webOrderText(webOrder),
      replyPayload: { webOrder, fingerprint }, createdAt: new Date(),
    } });
    await syncWebTurn(tx, row, { customerText: input.note });
    const order = await registerChatOrder(tx, conversationId, "shop:" + id + ":0", webOrder, row.createdAt, input.referral);
    // Preserve manual pauses and advisor assignments while allowing Astra to
    // acknowledge the receipt through the normal web delivery controls.
    const auto = !state?.assignedUserId && (!state || state.botEnabled) &&
      !!(await tx.astraDeliveryChannel.findUnique({ where: { channel: "WEB" } }))?.enabledFrom;
    await tx.conversation.update({
      where: { id: conversationId },
      data: { botEnabled: auto, status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR" },
    });
    if(webOrder.shippingPending) await webHandoff(tx,conversationId,id,auto && !paymentConcern(webOrder.note),{id:order.id,number:webOrder.number});
    else if (auto && input.confirmOrder && !paymentConcern(webOrder.note))
      await issuePaymentSheet(tx, conversationId, sheetPrefix + order.id, webOrder, row.createdAt);
    return { chatCode: code, message: orderMessage(row, webOrder) };
  });
  notifyWebChat(conversationId);
  return result;
}

function paymentConcern(note: string) {
  return /\b(?:pagu[eé]|pagad[oa]|deposit[eé]|yape[eé]|yapi[eé]|plin[eéi][eé]|transfer[ií]|abono|comprobante|voucher|cancelar|reembolso|pago realizado|hice (?:el|mi) pago)\b/i.test(
    note.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
}

export async function confirmFromChat(tx: Prisma.TransactionClient, conversationId: string, text: string, at: Date) {
  const request = confirmation(text);
  if (!request) return;
  const recent = await tx.astraSale.findMany({ where: { ...recentOrders(conversationId, +at),
    ...(request.number ? { order: { orderNumber: request.number } } : {}) },
    select: { order: { select: { orderNumber: true } } }, take: 2 });
  const number = recent.length === 1 && recent[0].order.orderNumber;
  if (!number) return;
  const match = await sheetOrder(tx, conversationId, number);
  if (!match || paymentConcern(match.original.note)) return;
  try {
    await verifyOrder(tx, match.original, number, match.original.shippingCents);
  } catch (error) {
    if (error instanceof WebOrderConflict) return;
    throw error;
  }
  await issuePaymentSheet(tx, conversationId, match.id, match.original, at);
}

export async function canReadPaymentSheet(sessionId: string, number: string) {
  const { conversationId } = webIdentity(sessionId, "");
  return prisma.$transaction(async tx => {
    const match = await sheetOrder(tx, conversationId, number);
    if (!match) return false;
    const message = await tx.chatMessage.findFirst({ where: { id: match.id, conversationId,
      senderType: "BOT", direction: "OUTBOUND", status: { in: ["sent", "read"] }, messageType: "IMAGE",
      metadata: { path: ["paymentSheet"], equals: sheetVersion } }, select: { id: true } });
    if (!message) return false;
    try {
      await verifyOrder(tx, match.original, number, match.original.shippingCents);
      return true;
    } catch (error) {
      if (error instanceof WebOrderConflict) return false;
      throw error;
    }
  });
}
