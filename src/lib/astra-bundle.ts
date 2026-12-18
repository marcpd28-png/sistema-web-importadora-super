import type { Context, Services } from "./astra-decision";
import { words, type Evidence, type Policy } from "./astra-policy";
import { identifiedProduct, publicLabel, quoteMatch } from "./astra-product-quote";
import { detailById, pickDetail, priceForQuantity } from "./astra-question";
import { requests, type ServiceTopic } from "./astra-requests";
import type { ShopAssistantProductCard as Card, ShopAssistantReply } from "./shop-assistant-types";
import { paymentMethods, warrantyCoverage } from "./super-bot";
import { formatCurrency } from "./utils";

// Persist only catalog identifiers, quantities, verified detail references and
// server-generated notices. Never persist customer text or model wording here.
type Quote = { code: string; quantity?: number; details: { label: string; id?: string }[] };
export type Bundle = { lines: Quote[]; topics: ServiceTopic[]; notices: string[]; bulk: boolean; complete: boolean };
type Source = (query: string, code?: string) => Promise<ShopAssistantReply>;
const topics: Record<ServiceTopic, string> = {
  shipping: "Envíos",
  location: "Ubicación",
  hours: "Horario",
  payment: "Pago por verificar",
  methods: "Medios de pago",
  order: "Pedido",
  human: "Atención personal",
  returns: "Posventa",
  warranty: "Garantía",
  receipt: "Comprobante de compra",
  discount: "Descuento",
};

async function serviceText(topic: ServiceTopic, deps: Services, policy: Policy) {
  switch (topic) {
    case "human":
      return "Entiendo que solicitas atención de una asesora. Podemos continuar por aquí.";
    case "payment":
      return "Gracias por avisar. Necesito revisar el comprobante antes de confirmar el pago.";
    case "order":
      return "Necesito verificar el estado del pedido antes de confirmar cualquier cambio o entrega.";
    case "returns":
      return "El caso requiere revisión personal con el comprobante de compra.";
    case "methods":
      return paymentMethods;
    case "receipt":
      return "Necesito verificar la emisión de boleta o factura para tu compra.";
    case "discount":
      return "Cualquier descuento adicional queda por confirmar.";
    case "warranty":
      return warrantyCoverage + " Se requiere el comprobante de compra. El plazo exacto del modelo se debe verificar.";
  }
  const configured = topic === "shipping" ? policy.shipping : topic === "location" ? policy.location : "";
  if (configured) return configured;
  const message = { shipping: "envíos", location: "ubicación", hours: "horario de atención" }[topic];
  const facts = await deps.findFacts({ message, recentMessages: [], maxProductCards: 1 }).catch(() => null);
  const answer = facts?.text.split("Ubicación:")[0].trim();
  if (answer && facts?.meta?.intent === topic && !facts.meta?.requiresAdvisor && !/https?:|www\./i.test(answer)) {
    return answer.replace(/;\s*([a-z])/g, (_, letter: string) => ". " + letter.toUpperCase());
  }
  return {
    shipping: "Necesito verificar la cobertura y el costo del envío.",
    location: "Necesito verificar la dirección de la tienda.",
    hours: "Necesito confirmar el horario de atención.",
  }[topic];
}

// Each requested product needs a verified card or a clarification, and
// each service question needs its own supported answer or explicit deferral.
const review: { status: 422; error: string; text?: never; evidence?: never } = {
  status: 422,
  error: "Esta consulta requiere una respuesta personal.",
};

export function renderBundle(cards: Card[], evidence: Evidence, policy: Policy) {
  const bundle = evidence.bundle;
  if (!bundle || cards.length !== bundle.lines.length) return review;
  const lines: string[] = [];
  let total = 0;
  let complete = bundle.complete;
  const currency = cards[0]?.unitPrice.replace(/[\d.,]+$/, "").trim();
  const products: Evidence["products"] = [];
  for (const [index, item] of cards.entries()) {
    const line = bundle.lines[index];
    if (
      !item.id ||
      item.code !== line.code ||
      item.id !== evidence.products[index]?.id ||
      !Number.isFinite(item.unitPriceValue) ||
      item.unitPriceValue <= 0 ||
      !Number.isInteger(item.stockUnits) ||
      item.stockUnits <= 0 ||
      /https?:|www\.|[\r\n]/i.test(item.name + item.code) ||
      item.unitPrice.replace(/[\d.,]+$/, "").trim() !== currency
    )
      return review;
    const q = line.quantity;
    const label = publicLabel(item);
    const title = cards.length > 1 || label.length > 90 ? item.code : label;
    const stock = item.stockUnits === 1 ? "Queda 1 unidad." : "Quedan " + item.stockUnits + " unidades.";
    let text = title + " · ";
    if (q && q > item.stockUnits) {
      text += stock + " No hay " + q + " disponibles por ahora.";
      complete = false;
    } else if (q) {
      const price = priceForQuantity(item, q);
      total += price.cents;
      text +=
        q +
        (q === 1 ? " unidad" : " unidades") +
        " a " +
        price.unit +
        " c/u. " +
        (cards.length > 1 ? "Subtotal " : "Total ") +
        price.total +
        ". " +
        stock;
    } else {
      complete = false;
      text += item.unitPrice + " por unidad. " + stock;
    }
    if (
      bundle.bulk &&
      (!q || q < item.wholesaleMinQty || !item.wholesalePrice || item.wholesalePriceValue === item.unitPriceValue)
    ) {
      text += priceForQuantity(item, 1).terms;
    }
    for (const spec of line.details) {
      const detail = detailById(item, spec.id);
      text += "\n" + (detail || "Pendiente de verificar en la ficha: " + spec.label + ".");
    }
    lines.push(text);
    products.push(
      cards.length === 1
        ? quoteMatch(item, { ...evidence, products: [] }, policy).evidence.products[0]
        : { id: item.id, code: item.code, name: item.name, price: item.unitPrice, stock: item.stockUnits, photo: null },
    );
  }
  if (complete && cards.length > 1) lines.push("Total de productos " + formatCurrency(total / 100, currency) + ".");
  lines.push(...bundle.notices);
  const text = lines.join("\n");
  // Never silently truncate the tail of a multi-part answer.
  if (!text || text.length > 1000 || products.length !== bundle.lines.length) return review;
  return {
    status: 200 as const,
    text,
    evidence: { ...evidence, products, recognized: cards.length === 1, comparison: false } satisfies Evidence,
  };
}

export async function prepareBundle(context: Context, policy: Policy, deps: Services, lookup: Source, media?: Evidence) {
  const plan = requests(context, policy);
  if (!plan) return;
  const { topics: requested, lines, details, quantityUnclear, other } = plan;
  const detailsFor = (code: string) => details.filter((d) => !d.code || d.code === code.toUpperCase());
  // Bound work per message. An oversized request goes to the adviser in full.
  if (lines.length > 12 || details.length * lines.length > 12) return review;
  if (plan.summary && !lines.length && !requested.length) return;
  const bundle: Bundle = { lines: [], topics: requested, notices: [], bulk: plan.bulk, complete: !quantityUnclear };
  const cards: Card[] = [];
  const answers = new Set<string>();
  const needsReview = new Set<string>();
  const labels: string[] = [];
  const unresolved = new Set<number>();
  for (const [index, line] of lines.entries()) {
    const facts = await lookup(line.query, line.code).catch((): ShopAssistantReply => ({ text: "Sin ficha verificada" }));
    if (facts.meta?.requiresAdvisor) return review;
    const card = line.code
      ? facts.products?.find((c) => c.code.toUpperCase() === line.code?.toUpperCase())
      : identifiedProduct(facts, "");
    if (
      !card ||
      !card.id ||
      card.stockUnits <= 0 ||
      !(card.unitPriceValue > 0) ||
      facts.meta?.intent === "product-unavailable" ||
      facts.searchClarification?.length
    ) {
      bundle.complete = false;
      unresolved.add(index);
      const label = line.code ? "del " + line.code : lines.length > 1 ? "del producto " + (index + 1) : "del producto";
      const candidates =
        !line.code && facts.meta?.intent !== "product-unavailable" && !facts.searchClarification?.length
          ? facts.products?.filter((c) => c.stockUnits > 0 && c.unitPriceValue > 0 && /^[a-z0-9_-]+$/i.test(c.code))
          : [];
      if (facts.meta?.intent === "product-unavailable") needsReview.add("No tengo disponibilidad confirmada " + label + ".");
      else if (candidates && candidates.length > 1)
        needsReview.add(
          "¿Qué modelo deseas consultar entre " +
            candidates
              .slice(0, 3)
              .map((c) => c.code)
              .join(", ") +
            "?",
        );
      else
        needsReview.add(
          "No pude confirmar el modelo y la disponibilidad " + label + ". ¿Me indicas el código exacto o una foto?",
        );
      continue;
    }
    if (cards.some((c) => c.id === card.id || c.code === card.code)) return review;
    const quote: Quote = { code: card.code, quantity: quantityUnclear ? undefined : line.quantity, details: [] };
    const references = await Promise.all(
      detailsFor(card.code).map(async ({ question }) => ({
        label:
          words(question)
            .match(
              /\b(garantia|medidas?|material|capacidad|peso|potencia|voltaje|autonomia|bateria|colores|compatibilidad)\b/,
            )?.[0]
            ?.replace("garantia", "garantía")
            .replace("bateria", "batería")
            .replace("autonomia", "autonomía") ?? "característica solicitada",
        id: await pickDetail(question, context.recentMessages, card, fetch),
      })),
    );
    quote.details.push(...references);
    cards.push(card);
    labels.push(card.code);
    bundle.lines.push(quote);
  }
  const replies = await Promise.all(requested.map((topic) => serviceText(topic, deps, policy)));
  for (const [i, topic] of requested.entries()) {
    if (!replies[i]?.trim()) return review;
    answers.add(replies[i]);
    if (topic === "shipping" && plan.shippingTime) answers.add("El plazo de entrega queda por confirmar con la agencia.");
    if (topic === "shipping" && plan.shippingCost && !/costo|tarifa/i.test(replies[i]))
      answers.add("Necesito confirmar el costo del envío según el destino.");
    labels.push(topics[topic]);
  }
  if (quantityUnclear) needsReview.add("¿Qué cantidad exacta deseas cotizar?");
  if (other) needsReview.add("Necesito revisar la consulta adicional con una asesora.");
  if (needsReview.size) labels.push("Aclaración pendiente");
  bundle.notices = [...answers, ...needsReview];
  if (
    cards.length + unresolved.size !== lines.length ||
    requested.length !== replies.length ||
    (unresolved.size && !needsReview.size) ||
    bundle.lines.some((line) => line.details.length !== detailsFor(line.code).length)
  )
    return review;
  const evidence: Evidence = {
    ...media,
    bundle,
    history: context.recentMessages.length,
    writer: "Datos verificados de la tienda",
    products: cards.map((p) => ({
      id: p.id,
      name: p.name,
      code: p.code,
      price: p.unitPrice,
      stock: p.stockUnits,
      photo: null,
    })),
    reason: labels.join(" · "),
    ...(cards.length === 1 ? { shopping: { query: words(cards[0].code), specific: true } } : {}),
  };
  return renderBundle(cards, evidence, policy);
}
