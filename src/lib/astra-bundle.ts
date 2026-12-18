import type { Context, Services } from "./astra-decision";
import { words, type Evidence, type Policy } from "./astra-policy";
import { identifiedProduct, publicLabel, quoteMatch } from "./astra-product-quote";
import { detailById, pickDetail, priceForQuantity, verifiedDetails } from "./astra-question";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { getPublicProductName } from "./product-name";
import { requests, type ServiceTopic } from "./astra-requests";
import type { ShopAssistantProductCard as Card, ShopAssistantReply } from "./shop-assistant-types";
import { paymentMethods, warrantyCoverage, whatsappContact } from "./super-bot";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import { formatCurrency } from "./utils";

// Persist only catalog identifiers, quantities, verified detail references and
// server-generated notices. Never persist customer text or model wording here.
type Quote = {
  code: string;
  quantity?: number;
  option?: boolean;
  fullDetails?: boolean;
  details: { label: string; id?: string }[];
};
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
  contact: "Contacto de ventas",
  purchase: "Proceso de compra",
  catalog: "Catálogo",
  gift: "Regalo",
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
      return "Lamento el inconveniente. Para evaluar el cambio, una asesora debe revisar la falla y el comprobante de compra. ¿Puedes compartirlos por aquí?";
    case "contact":
      return whatsappContact.replace("; ", ". ");
    case "purchase":
      return "Para comprar, indica el modelo, la cantidad y si prefieres recojo o envío. Revisamos disponibilidad y total antes del pago.";
    case "catalog":
      return policy.catalog === "portal"
        ? "Catálogos por categoría " + catalogPortalUrl
        : policy.catalog === "advisor"
          ? "Permíteme revisar el catálogo adecuado."
          : "¿De qué tipo de productos te gustaría ver el catálogo?";
    case "gift":
      return "Para mostrarte opciones de regalo del catálogo, ¿para qué edad buscas y qué presupuesto tienes?";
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
      (line.option && item.unitPriceValue <= 1) ||
      !Number.isInteger(item.stockUnits) ||
      item.stockUnits <= 0 ||
      /https?:|www\.|[\r\n]/i.test(item.name + item.code) ||
      item.unitPrice.replace(/[\d.,]+$/, "").trim() !== currency
    )
      return review;
    const q = line.quantity;
    const label = publicLabel(item);
    const title = line.option
      ? label.length > 80
        ? label.slice(0, 60) + "… (" + item.code + ")"
        : label
      : cards.length > 1 || label.length > 90
        ? item.code
        : label;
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
        (cards.length > 1 && !line.option ? "Subtotal " : "Total ") +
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
    if (line.fullDetails) {
      const description = verifiedDetails(item).filter(
        (v) => !words(item.name).includes(words(v)) && !words(v).includes(words(getPublicProductName(item.name))),
      );
      text +=
        "\n" +
        (description.length
          ? description.join("\n")
          : "La ficha solo indica los datos del nombre. Para ampliar las especificaciones necesito verificarlas con la tienda.");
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
  if (complete && cards.length > 1 && !bundle.lines.some((l) => l.option))
    lines.push("Total de productos " + formatCurrency(total / 100, currency) + ".");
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

export async function exactTitle(query: string, load = identities, refresh = currentOptions): Promise<ShopAssistantReply> {
  const requested = words(query);
  const missing = { text: "Ficha sin verificar" };
  if (requested.length < 5) return missing;
  const rows = (await load()).filter((row) => {
    if (!row.isVisible || row.stockUnits < 1 || Number(row.unitPrice) <= 0) return false;
    const name = words(getPublicProductName(row.name));
    // The ERP sometimes appends "(COD;MJ36)" to a title already ending in MJ36.
    const repeated = name.match(/ (\w+) cod \1$/);
    return name === requested || (repeated && name.slice(0, -(" cod " + repeated[1]).length) === requested);
  });
  if (rows.length !== 1) return missing;
  const [product] = await refresh(rows);
  if (!product || product.id !== rows[0].id || product.code !== rows[0].code || product.name !== rows[0].name) return missing;
  return { text: product.name, products: [product], contextProductCode: product.code, meta: { intent: "product-detail" } };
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
  const choices = new Set<number>();
  for (const [index, line] of lines.entries()) {
    const facts = await (line.fullDetails ? exactTitle(line.query) : lookup(line.query, line.code)).catch(
      (): ShopAssistantReply => ({ text: "Sin ficha verificada" }),
    );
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
          ? facts.products?.filter((c) => c.id && c.stockUnits > 0 && c.unitPriceValue > 0 && /^[()a-z0-9_-]+$/i.test(c.code))
          : [];
      // Multiple verified models are alternatives. Keep them refreshable but
      // never add the choices together as if the customer ordered each one.
      if (facts.catalogGallery && candidates && candidates.length > 1 && !details.length) {
        const options = candidates
          .filter((c) => c.unitPriceValue > 1 && !cards.some((p) => p.id === c.id || p.code === c.code))
          .sort((a, b) => a.unitPriceValue - b.unitPriceValue)
          .slice(0, Math.min(3, policy.products));
        if (options.length) {
          choices.add(index);
          unresolved.delete(index);
          for (const option of options) {
            cards.push(option);
            labels.push(option.code);
            bundle.lines.push({
              code: option.code,
              quantity: quantityUnclear ? undefined : line.quantity,
              option: true,
              details: [],
            });
          }
          continue;
        }
      }
      if (line.fullDetails)
        needsReview.add(
          "No pude verificar la ficha exacta de ese modelo. ¿Puedes compartir el código de la tienda o una foto de la etiqueta?",
        );
      else if (facts.meta?.intent === "product-unavailable")
        needsReview.add("No tengo disponibilidad confirmada " + label + ".");
      else if (!line.code && /\b(?:robot|robots) (?:con )?(?:ia|inteligencia artificial)\b/.test(words(line.query)))
        needsReview.add(
          "¿Buscas un robot de compañía u otro tipo de robot? Así puedo revisar qué funciones de inteligencia artificial incluye cada modelo.",
        );
      else if (!line.code && /\b(?:dron|drone|drones) (?:para |de )?fumiga/.test(words(line.query)))
        needsReview.add("No pude verificar un dron para fumigación. ¿Tienes el código o una foto del modelo?");
      else if (!line.code && line.quantity && !quantityUnclear)
        needsReview.add(
          "Para cotizar " + line.quantity + " unidades, ¿me confirmas el código exacto o me compartes una foto?",
        );
      else if (candidates && candidates.length > 1)
        needsReview.add(
          "¿Qué modelo deseas consultar entre " +
            candidates
              .slice(0, 3)
              .map((c) => c.code)
              .join(", ") +
            "?",
        );
      else if (lines.length === 1 && plan.bulk)
        needsReview.add("Necesito confirmar el modelo para verificar el precio por mayor. ¿Tienes el código o una foto?");
      else
        needsReview.add(
          "No pude confirmar el modelo y la disponibilidad " + label + ". ¿Me indicas el código exacto o una foto?",
        );
      continue;
    }
    if (cards.some((c) => c.id === card.id || c.code === card.code)) return review;
    const quote: Quote = {
      code: card.code,
      quantity: quantityUnclear ? undefined : line.quantity,
      ...(line.fullDetails ? { fullDetails: true } : {}),
      details: [],
    };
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
  if (choices.size && !requested.includes("purchase")) answers.add("¿Qué modelo te interesa?");
  if (other) needsReview.add("Necesito revisar la consulta adicional con una asesora.");
  if (needsReview.size) labels.push("Aclaración pendiente");
  bundle.notices = [...answers, ...needsReview];
  if (
    cards.length > 12 ||
    bundle.lines.filter((l) => !l.option).length + choices.size + unresolved.size !== lines.length ||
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
