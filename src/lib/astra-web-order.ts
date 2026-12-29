import { receiptNotice } from "./astra-receipt-balance";
import {quotedOrder} from "./web-order";
import {storePickup} from "./delivery-quote";
import { validCustomer } from "./astra-conversation";
import { asksWallet, paymentNotice, walletReply } from "./astra-wallet";
import { recentOrders } from "./astra-payment-review";
import { confirmation, sheetPrefix } from "./astra-payment-sheet";
import { normalizeRequest } from "./astra-sales-context";
import { courierPickupLabel, shalomTransferMessage, storedWebOrder, webMoney, type WebOrder } from "./web-order";
import type { Turn } from "./whatsapp-draft";
import { prisma } from "./prisma";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { verifiedContents } from "./astra-contents";
import { isAdultAssistantProduct } from "./shop-assistant";
import { getPublicProductName } from "./product-name";
import { words } from "./astra-policy";

type Topic = "received" | "items" | "total" | "delivery" | "box" | "panel" | "availability" | "payment" | "methods";
const needsItem = (topic: Topic) => topic === "box" || topic === "panel" || topic === "availability";
export type OrderReference = { conversationId: string; messageId: string; number: string; topic: Topic; explicit?: boolean };
export const orderMessage = /^shop:order-[a-f0-9]{64}:0$/;

function question(text: string): Topic | undefined {
  const q = normalizeRequest(text).replace(/^(?:y |me dices |me puedes decir )/, "");
  if (asksWallet(text, q)) return "methods";
  if (paymentNotice(text)) return "payment";
  if (/^(?:(?:ya )?(?:te |les )?(?:yapee|yapie|plinee|plinie)|(?:ya )?(?:pague|(?:hice|realice) (?:el|mi) pago|deposite|transferi)(?: (?:por|con|via) (?:yape|plin|transferencia))?|(?:ya )?(?:recibieron|llego|figura|confirmaron) (?:el |mi )?(?:pago|abono|yape|plin|deposito)|(?:estado de |como va |que paso con )mi pago|(?:ya )?esta pagado (?:el |mi )?pedido)$/.test(q))
    return "payment";
  if (/^(?:(?:aun |todavia )?(?:(?:lo |la )?tienes?|tienen|esta|sigue|hay) disponibles?|(?:aun |todavia )?(?:hay|tienes?|tienen) stock|disponibilidad|disponible)(?: estoy esperando)?$/.test(q)) return "availability";
  if (/^(?:viene complet[oa]|que (?:incluye|trae) (?:el producto|la caja|el equipo)|que viene en la caja)$/.test(q)) return "box";
  if (/^(?:(?:viene(?: complet[oa])? )?co?n|incluye|trae) (?:su |el |un )?panel(?: solar)?$/.test(q)) return "panel";
  if (/^(?:mi pedido|que pedi|que estoy pidiendo|que productos pedi|que productos son|que (?:hay|tengo|incluye|tiene|contiene)(?: en)? (?:mi |el )?(?:pedido|carrito)|(?:detalle|resumen|productos|cantidades) (?:de|del|de mi) (?:pedido|carrito)|cuantas (?:unidades|cajas) pedi|cual es mi pedido|que habia en mi carrito)$/.test(q)) return "items";
  if (/^(?:total|cuanto (?:es|seria|sale|suma|cuesta|queda|debo pagar)|(?:cual es |cuanto es )?(?:el )?total|cuanto tengo que pagar)(?: (?:en total|todo|con envio|con delivery|a pagar|(?:de mi|del|mi) (?:pedido|carrito)))?$/.test(q)) return "total";
  if (/^(?:el envio|el delivery|cuanto (?:es|cuesta|sale) (?:el )?(?:envio|delivery)|(?:es|elegi) (?:recojo|delivery)|incluye (?:el )?(?:envio|delivery))$/.test(q)) return "delivery";
  if (/^(?:llego mi pedido|recibieron mi pedido|ya (?:hice|envie) mi pedido|(?:cual es )?(?:el |mi )?numero (?:de mi|de|del) pedido)$/.test(q)) return "received";
}

// Only a server-created receipt can supply products or amounts. The customer's
// free-form note never becomes instructions or part of the generated answer.
export function orderContext(conversationId: string, turns: Turn[], history: number) {
  const last = turns[0];
  if (!last || !validCustomer(last) || last.media) return;
  const topic = last.webOrder ? "received" : question(last.content);
  if (!topic) return;
  const requested = topic === "payment" ? paymentNotice(last.content)?.number : undefined;
  let recheck = false;
  for (const t of turns.slice(0, history + 1)) {
    if (t.media || t.status === "deleted" || t.status === "failed" ||
        +last.createdAt - +t.createdAt > 86_400_000) return;
    if (t.astraReply && t.direction === "OUTBOUND") continue;
    if (t !== last && validCustomer(t) && confirmation(t.content)) continue;
    if (!needsItem(topic) && t.direction === "OUTBOUND" && t.senderType === "BOT" &&
        /^shop-status-(paid|cancel)-/.test(t.id)) {
      recheck = true;
      continue;
    }
    if (!validCustomer(t)) return;
    if (t.webOrder && orderMessage.test(t.id)) {
      if (requested && requested !== t.webOrder.number) continue;
      if (needsItem(topic) && t.webOrder.items.length !== 1) return;
      const ref: OrderReference = { conversationId, messageId: t.id, number: t.webOrder.number, topic,
        ...(requested ? { explicit: true } : {}) };
      return { ref, order: t.webOrder, recheck };
    }
    const prior = question(t.content);
    if (!prior || (needsItem(topic) && !needsItem(prior))) return;
  }
}

// A receipt identifies the item but cannot prove what is packed with it.
// Recheck the name and the published contents without requoting today's
// price, exposing the order note or asking for a new quantity.
export async function orderAnswer(order: WebOrder, topic: Topic,
  io = { identities, currentOptions }) {
  if (topic === "payment" || topic === "methods") return;
  if (topic !== "box" && topic !== "panel" && topic !== "availability") return receiptReply(order, topic);
  if (order.items.length !== 1) return;
  const item = order.items[0];
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(item.code) || item.mode !== "unit") return;
  const matches = (await io.identities()).filter(r => r.code === item.code &&
    words(getPublicProductName(r.name)) === words(getPublicProductName(item.name)));
  if (matches.length !== 1 || isAdultAssistantProduct(matches[0])) return;
  const row = matches[0];
  const [card] = await io.currentOptions([row]);
  if (card && (card.id !== row.id || card.code !== row.code || card.name !== row.name ||
      card.artwork?.conflict || isAdultAssistantProduct(card))) return;
  if (topic === "availability") {
    if (!card || !row.isVisible || !(card.unitPriceValue > 1 && card.stockUnits > 0))
      return "No puedo confirmar stock del " + item.code + " de tu carrito. ¿Te muestro una alternativa disponible?";
    const units = (n: number) => n + (n === 1 ? " unidad" : " unidades");
    if (card.stockUnits < item.quantity) return "Del " + item.code + " solo hay " + units(card.stockUnits) +
      " en este momento. ¿Te sirve esa cantidad?";
    const next = order.lima ? "Elegiste envío a " + order.lima.district + "." :
      order.shalom ? "Elegiste Shalom en " + order.shalom.agency + ". El flete se paga al recoger." :
      order.delivery === "pickup" ? "¿Qué día te gustaría recogerlo?" : "¿En qué distrito o ciudad lo recibirías?";
    return "Sí, hay stock para " + units(item.quantity) + " del " + item.code +
      " de tu carrito. Aún no está reservado. " + next;
  }
  const list = card ? verifiedContents(card) : "";
  const label = "Para el producto " + item.code + " de tu carrito, ";
  const panel = topic === "panel";
  if (list && (!panel || /(?:^|, | y )(?:un |1 )?panel solar\b/i.test(list))) return label + "la ficha confirma que incluye " + list + ".";
  if (panel) return label + "no tengo confirmado que incluya el panel. ¿Necesitas que venga incluido para continuar?";
  return label + "la ficha no detalla todo lo que viene en la caja. ¿Qué accesorio necesitas confirmar?";
}

export function receiptReply(order: WebOrder, topic: Exclude<Topic, "box" | "panel" | "availability" | "payment" | "methods">, paid = false, sheet = false) {
  const money = (cents: number) => webMoney(cents, order.currency);
  if(order.shippingPending) return "Pedido "+order.number+" · Productos "+money(order.subtotalCents)+". Una asesora cotizará el envío. Espera el total antes de pagar.";
  const delivery = order.delivery === "pickup" ? (order.pickupByCourier ? courierPickupLabel + " en " : "Recojo sin costo en ") + storePickup.address + "." :
    order.lima ? "Envío a " + order.lima.district + " por " + money(order.shippingCents) + "." :
    order.shippingPending===false ? "Envío de "+money(order.shippingCents)+"." : "Envío estimado de " + money(order.shippingCents) + ".";
  const summary = order.shalom ? (paid ? "Pagaste a Super " : "Pago a Super ") +
    money(order.totalCents) + ". " + (order.shalomTransfer ? shalomTransferMessage(order) + " " : "") +
    "Pagas el flete a Shalom al recoger en " + order.shalom.agency + "." :
    "Subtotal de " + money(order.subtotalCents) + ". " + delivery +
    (paid ? " Total pagado de " : (sheet && order.delivery === "pickup" || order.shippingPending===false) ? " Total de " : " Total estimado de ") + money(order.totalCents) + ".";
  const lines = [topic === "received" ? "¡Gracias por enviarme tu pedido! Recibí tu solicitud " + order.number + "." :
    "Con gusto. Este es el detalle de tu pedido " + order.number + "."];
  if (topic === "items" || topic === "received") {
    for (const item of order.items) {
      const unit = item.mode === "box"
        ? (item.quantity === 1 ? "caja" : "cajas") + " de " + item.unitsPerBox + " unidades"
        : item.quantity === 1 ? "unidad" : "unidades";
      const label = item.name.replace(/\s+/g, " ").trim().slice(0, 102);
      const name = /https?:|www\.|[@<>]/i.test(label) ? "" : label + " ";
      const line = "• " + item.quantity + " " + unit + " de " + name + "(" + item.code + ") por " +
        money(item.lineCents) + (item.wholesale ? " al por mayor." : ".");
      if (lines.join("\n").length + line.length > 660) {
        lines.push("Puedes ver los demás productos en el detalle del carrito.");
        break;
      }
      lines.push(line);
    }
  }
  lines.push(summary, paid ? "Pago confirmado. No necesitas volver a pagar." :
    sheet ? (order.delivery === "pickup" || order.shippingPending===false ? "Tienes el QR y las cuentas en la ficha de este pedido." :
      "Espera el costo final del envío antes de pagar.") :
    "Falta confirmar el stock y el monto final. Tu pedido seguirá pendiente hasta verificar el abono en la cuenta de la tienda.");
  return lines.join("\n");
}

export async function refreshOrder(ref: OrderReference) {
  if (!orderMessage.test(ref.messageId)) return;
  const row = await prisma.chatMessage.findFirst({
    where: { id: ref.messageId, conversationId: ref.conversationId, direction: "INBOUND", senderType: "CUSTOMER",
      conversation: { channel: "WEB" } },
    select: { status: true, metadata: true },
  });
  if (!row || row.status === "deleted" || row.status === "failed") return;
  let order = storedWebOrder(row.metadata);
  if (!order || order.number !== ref.number) return;
  if (ref.topic === "box" || ref.topic === "panel" || ref.topic === "availability") return orderAnswer(order, ref.topic);
  const sale = await prisma.astraSale.findUnique({ where: { receiptId: ref.messageId }, include: { order: true,handoff:true } });
  if (!sale) {
    if (ref.topic === "methods") return walletReply();
    if (ref.topic !== "payment") return receiptReply(order, ref.topic);
    return;
  }
  order=quotedOrder(order,sale.handoff)!;
  if (sale.conversationId !== ref.conversationId || sale.order.isTest ||
      sale.order.orderNumber !== ref.number || Math.round(Number(sale.order.total) * 100) !== order.totalCents) return;
  if (ref.topic === "payment" && !ref.explicit &&
      await prisma.astraSale.count({ where: recentOrders(ref.conversationId) }) > 1)
    return "Hay varios pedidos en este chat. Escribe «Ya pagué» seguido del código del pedido que pagaste. No vuelvas a pagar.";
  if (sale.order.status === "CANCELED") return "Tu pedido " + ref.number + " figura cancelado. Si hiciste un abono, el equipo debe revisarlo.";
  if (sale.order.status === "PENDING" && !sale.confirmedAt) {
    if (sale.paymentReportedAt && (ref.topic === "payment" || ref.topic === "methods")) {
      const notice = await receiptNotice(sale.orderId, "WEB", ref.conversationId);
      if (notice) return notice.content;
      return "Recibimos tu aviso del pedido " + ref.number + ". El equipo verificará el abono en la cuenta de la tienda. No vuelvas a pagar. Te avisaremos aquí.";
    }
    if(sale.handoff?.kind==="pickup_shipping")return "Tu pedido "+ref.number+" figura para recojo y solicitaste envío. Coordina el flete por separado con la asesora en este chat. Si ya pagaste, no repitas el abono.";
    const attached = ref.topic !== "payment" && !!(await prisma.chatMessage.findFirst({ where: {
      id: sheetPrefix + sale.orderId, conversationId: ref.conversationId, status: { in: ["sent", "read"] }, senderType: "BOT",
    }, select: { id: true } }));
    if(order.shippingPending) return receiptReply(order,"received");
    if (ref.topic === "methods") return attached ? "La ficha del pedido " + ref.number +
      " contiene el QR para Yape o Plin y las cuentas de BCP e Interbank. " +
      (order.delivery === "pickup" || order.shippingPending===false ? "Verifica el titular antes de pagar." : "Espera el costo final del envío antes de pagar.")
      : walletReply(ref.number);
    if (ref.topic !== "payment") return receiptReply(order, ref.topic, false, attached && !sale.paymentReportedAt);
    return "Tu pedido " + ref.number + " sigue pendiente de verificación. Si ya pagaste, no vuelvas a pagar. Te avisaremos aquí cuando se confirme el abono.";
  }
  if (sale.confirmedAt && sale.settlementKey && ["BANK", "STAFF"].includes(sale.paymentSource ?? "") &&
      ["PAID", "SHIPPED", "DELIVERED"].includes(sale.order.status)) {
    if (ref.topic !== "payment" && ref.topic !== "methods") return receiptReply(order, ref.topic, true);
    return "El pago de " + webMoney(order.totalCents, "S/") + " del pedido " + ref.number + " ya está confirmado.";
  }
}
