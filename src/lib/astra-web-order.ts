import { validCustomer } from "./astra-conversation";
import { normalizeRequest } from "./astra-sales-context";
import { storedWebOrder, webMoney, type WebOrder } from "./web-order";
import type { Turn } from "./whatsapp-draft";
import { prisma } from "./prisma";

type Topic = "received" | "items" | "total" | "delivery";
export type OrderReference = { conversationId: string; messageId: string; number: string; topic: Topic };
export const orderMessage = /^shop:order-[a-f0-9]{64}:0$/;

function question(text: string): Topic | undefined {
  const q = normalizeRequest(text).replace(/^(?:y |me dices |me puedes decir )/, "");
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
  for (const t of turns.slice(0, history + 1)) {
    if (t.media || t.status === "deleted" || t.status === "failed" ||
        +last.createdAt - +t.createdAt > 86_400_000) return;
    if (t.astraReply && t.direction === "OUTBOUND") continue;
    if (!validCustomer(t)) return;
    if (t.webOrder && orderMessage.test(t.id)) {
      const ref: OrderReference = { conversationId, messageId: t.id, number: t.webOrder.number, topic };
      return { ref, order: t.webOrder };
    }
    if (!question(t.content)) return;
  }
}

export function receiptReply(order: WebOrder, topic: Topic) {
  const money = (cents: number) => webMoney(cents, order.currency);
  const delivery = order.delivery === "pickup" ? "Recojo en tienda sin costo." :
    "Envío estimado de " + money(order.shippingCents) + ".";
  const summary = "Subtotal de " + money(order.subtotalCents) + ". " + delivery +
    " Total estimado de " + money(order.totalCents) + ".";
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
  lines.push(summary, "Queda pendiente que un asesor confirme el stock y el monto final.");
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
  const order = storedWebOrder(row.metadata);
  if (order && order.number === ref.number) return receiptReply(order, ref.topic);
}
