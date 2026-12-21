import { prisma } from "./prisma";
import { normalizeRequest } from "./astra-sales-context";
import { words } from "./astra-policy";
import { offerQuantity } from "./astra-requests";
import { deliveryDestination } from "./astra-brief-offer";

type Topic = "compra" | "precio" | "envio" | "catalogo";
type Action = "modelo" | "cantidad" | "destino";
export const stepText: Record<Action, string> = {
  modelo: "¿Qué producto te interesa? Puedes indicar el modelo o enviar una foto.",
  cantidad: "¿Cuántas unidades necesitas para calcular el total?",
  destino: "¿En qué distrito y ciudad quieres recibirlo?",
};
type Example = {
  channel: string;
  conversationId: string;
  question: string;
  answer: string;
  next: string | null;
};
export type Trend = {
  topic: Topic;
  action: Action;
  chats: number;
  continued: number;
  example: { channel: string; conversationId: string };
};

function topicOf(q: string): Topic | undefined {
  if (
    /\b(pago|comprobante|pague|garantia|devolucion|reclamo|falla|transferi|cancelar|abono|ya compre)\b/.test(q)
  )
    return;
  if (/\bcatalogo\b/.test(q)) return "catalogo";
  if (/\b(envios?|delivery|envian|provincia)\b/.test(q)) return "envio";
  if (/\b(comprar|quiero|deseo|me interesa|llevo|pedido|quisiera)\b/.test(q)) return "compra";
  if (/\b(precios?|cuanto|cuesta|costo|por mayor)\b/.test(q)) return "precio";
}
export function measureSteps(pairs: Example[]) {
  const stats = new Map<
    string,
    { topic: Topic; action: Action; all: Set<string>; next: Set<string>; example: Trend["example"] }
  >();
  for (const row of pairs) {
    const topic = topicOf(normalizeRequest(row.question));
    const a = words(row.answer),
      q = normalizeRequest(row.next || "");
    if (!topic || (!q && !a) || /\b(pago|abono|deposito|comprobante|cancelar|reclamo|yape|plin)\b/.test(a))
      continue;
    const action: Action | undefined =
      /\b(cuantas? (?:unidades|piezas|necesita|desea)|que cantidad|cuantos (?:necesita|desea))/.test(a)
        ? "cantidad"
        : /\b(que (?:modelo|producto|articulo)|envia(?:me)? (?:una |la )?foto|compartir (?:la |una )?foto|codigo del producto)\b/.test(
              a,
            )
          ? "modelo"
          : /\b(que (?:ciudad|distrito|provincia)|donde (?:seria|recibe|recibiria))\b/.test(a)
            ? "destino"
            : undefined;
    if (!action) continue;
    const key = topic + "-" + action,
      id = row.channel + "/" + row.conversationId;
    const value = stats.get(key) ?? {
      topic,
      action,
      all: new Set<string>(),
      next: new Set<string>(),
      example: { channel: row.channel, conversationId: row.conversationId },
    };
    value.all.add(id);
    const helpful =
      action === "cantidad"
        ? !!offerQuantity(q)
        : action === "destino"
          ? !!deliveryDestination(q)
          : /\b(?:[a-z]{1,3}\d{3,5}|ventilador|tablet|proyector|televisor|parlante|audifonos|camara|laptop|microfono|cargador)\b/.test(
              q,
            );
    if (helpful && !/\d{7}|\b(?:no|nunca|cancelar|pague|reclamo)\b/.test(q)) value.next.add(id);
    stats.set(key, value);
  }
  return [...stats.values()]
    .map((v) => ({
      topic: v.topic,
      action: v.action,
      chats: v.all.size,
      continued: v.next.size,
      example: v.example,
    }))
    .sort((a, b) => b.continued - a.continued || b.chats - a.chats);
}
// Retain only counts and a link, never the text of a customer or an advisor.
// A response to a question is an engagement signal, not a paid conversion.
const cache = new Map<string, { expires: number; value: Promise<Trend[]> }>();
export function salesLessons(channel = "") {
  if (!["", "WHATSAPP", "WEB"].includes(channel)) return Promise.resolve([] as Trend[]);
  const hit = cache.get(channel);
  if (hit && hit.expires > Date.now()) return hit.value;
  const from = new Date(Date.now() - 30 * 86400000);
  const value = prisma.$queryRaw<Example[]>`
    WITH t AS (SELECT c.channel::text AS channel, c.id AS "conversationId",m."createdAt" AS at,
      m."senderType" AS who,lag(m."senderType") OVER h AS prev,lead(m."senderType") OVER h AS after,
      lag(m."createdAt") OVER h AS beforetime,lead(m."createdAt") OVER h AS aftertime,
      left(m.content,300) AS answer,lag(left(m.content,240)) OVER h AS question,lead(left(m.content,100)) OVER h AS reply
      FROM "ChatMessage" m JOIN "Conversation" c ON c.id=m."conversationId"
      WHERE m."createdAt">=${from} AND c.channel IN ('WEB','WHATSAPP') AND (${channel}='' OR c.channel::text=${channel})
        AND coalesce(m.status,'') NOT IN ('failed','deleted')
      WINDOW h AS (PARTITION BY c.id ORDER BY m."createdAt",m.id))
    SELECT channel,"conversationId",question,answer,CASE WHEN after='CUSTOMER' AND aftertime-at<interval '1 hour' THEN reply END AS next
    FROM t WHERE who='AGENT' AND prev='CUSTOMER' AND at-beforetime<interval '24 hours' AND question IS NOT NULL AND answer IS NOT NULL
    ORDER BY at DESC LIMIT 3000`
    .then(measureSteps)
    .catch(() => [] as Trend[]);
  cache.set(channel, { expires: Date.now() + 300000, value });
  return value;
}
export function chooseStep(rows: Trend[], topic: Topic, allowed: Action[]) {
  const row = rows.find(
    (v) => v.topic === topic && v.continued >= 3 && v.continued * 2 >= v.chats && allowed.includes(v.action),
  );
  return row ? stepText[row.action] : undefined;
}
