import { isProductPriceQuestion } from "./product-reference";
import { paymentMethods, reportedPayment } from "./astra-wallet";
export { paymentMethods } from "./astra-wallet";
import { PET_QUESTION } from "./bot-corrections/messenger-pet";
import { answerShopAssistant, normalizeAssistantText } from "./shop-assistant";
import {
  CatalogPdfImageCoverageError,
  CatalogPdfProductCoverageError,
  CatalogPdfSizeLimitError,
  generateCatalogPdfBundle,
  parseAiRobotCatalogRequest,
  parseCatalogRequest,
  parseSecurityCameraPurchaseCatalogRequest,
  type CatalogRequest,
  type GeneratedCatalogPdf,
  type GeneratedCatalogPdfBundle,
} from "./catalog-pdf";
import { prisma } from "./prisma";
import { findAllCatalogProductIds, normalizeProductQuery, productQueryTerms } from "./catalog-query";
import { customerSpelling } from "./astra-spelling";
import { catalogStoreSearchUrl, resolveStorefrontCatalogQuery } from "./store-catalog";
import { isCatalogRequest } from "./catalog-intent";
import type { ShopAssistantReply } from "./shop-assistant-types";
import { getConfiguredMessengerUrl } from "./messenger-url";
import {
  composeLiveSuperBotReply,
  isSuperBotLiveAiEnabled,
  type SuperBotLiveReplyInput,
} from "./super-bot-live-ai";
import { liveSuperBotModel } from "./super-bot-model";
import {
  attachmentFallbackText,
  matchSimulatorProductImage,
  simulatorImageMatchFallbackText,
  unreadableImagePriceText,
  type SimulatorImageMatch,
} from "./super-bot-simulator-image-match";
import { PUBLIC_MESSENGER_URL } from "./utils";
import type { FanReply } from "./bot-corrections/messenger-fan";
import { DEFAULT_STORE_HOURS, isStoreHoursQuestion, storeHoursAnswer } from "./store-hours";
import { catalogInstructions, catalogPortalUrl as CATALOG_PORTAL_URL } from "./web-assistant-shortcuts";

export type SuperBotInput = {
  /** Set only by the authenticated adapter after checking the active rule. */
  messengerCorrection?: "clarify" | "remind" | "acknowledge" | FanReply;
  message: string;
  productContextCode?: string | null;
  contextCategorySlug?: string | null;
  recentMessages?: Array<{ role: "assistant" | "user"; text: string }>;
  /** Product cards the trusted channel already displayed to this customer. */
  shownProductCodes?: string[];
  /** Set only by a trusted channel adapter or conversation store. */
  isFirstContact?: boolean;
  hasAttachments?: boolean;
  /** One channel-validated image, never sourced from arbitrary customer text. */
  imageDataUrl?: string;
  /** Internal channel policy; never sourced from customer input. */
  catalogPdfMaxBytes?: number;
  /** Storefront-only visual capacity. External channel adapters stay compact. */
  maxProductCards?: number;
};

function contactAction(href: string) {
  return { label: "Hablar con un asesor", href, accent: true } as const;
}

const VIRTUAL_STORE_URL = "https://tiendavirtualsuper.com/";
const MAX_CATALOG_REFERENCE_PRODUCTS = 3;

function initialWelcomeText(hours: string) {
  return `👋💙 ¡Hola! Soy Superbot de Importaciones Super.

${catalogInstructions}

👩‍💼 ATENCIÓN PERSONALIZADA
📦 Kimberlin — Mayor y cajón: 960 890 271
🛍️ Dayana — Solo por unidad: 973735781

🛒 TIENDA VIRTUAL
👉 https://tiendavirtualsuper.com


🎬 SÍGUENOS EN TIKTOK
👉 https://www.tiktok.com/@super_importaciones

📍 Av. Abancay 752, Cercado de Lima.
🕗 ${hours}

😊 ¿Qué producto buscas y cuántas unidades necesitas?`;
}

export function isCatalogLinkRequest(message: string) {
  return isCatalogRequest(message);
}

type SuperBotDependencies = {
  answerShopAssistant?: (input: SuperBotInput & { browsingCatalog?: boolean }) => Promise<ShopAssistantReply>;
  resolveStorefrontCatalogQuery?: (query: string) => Promise<string | null>;
  composeLiveReply?: (input: SuperBotLiveReplyInput) => Promise<ShopAssistantReply>;
  /** Preferred complete-collection contract. */
  generateCatalogPdfBundle?: (request: CatalogRequest, options?: { maxBytes?: number }) => Promise<GeneratedCatalogPdfBundle>;
  /** Compatibility injection for callers/tests still producing one file. */
  generateCatalogPdf?: (request: CatalogRequest) => Promise<GeneratedCatalogPdf>;
  getMessengerUrl?: () => Promise<string>;
  getSupportHours?: () => Promise<string | null>;
  matchProductImage?: (imageDataUrl: string, context?: Pick<SuperBotInput, "message" | "recentMessages">) => Promise<SimulatorImageMatch>;
};

function catalogLinkReply(): ShopAssistantReply {
  return {
    text: catalogInstructions,
    quickActions: [
      { label: "📚 Ver catálogos", href: CATALOG_PORTAL_URL, accent: true },
    ],
    meta: { intent: "catalog-link", usedOllama: false },
  };
}

async function readSupportHours() {
  if (!process.env.DATABASE_URL) return null;
  const settings = await prisma.storeSettings.findUnique({ where: { id: 1 }, select: { supportHours: true } });
  return settings?.supportHours ?? null;
}

function productCatalogLabel(query: string) {
  return query.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function catalogProductCount(reply: ShopAssistantReply) {
  if (reply.catalogMatchCount !== undefined) return reply.catalogMatchCount;
  const match = reply.text.match(/\bTenemos\s+(\d+)\s+productos\b/i);
  return match ? Number(match[1]) : null;
}

/** A catalogue by product/category is a guided store search first: customers
 * see three real examples, get every matching live item, and may then request
 * a PDF only when there is a collection larger than those examples. */
function catalogDiscoveryReply(
  reply: ShopAssistantReply,
  storefrontQuery: string | null,
  unavailableQuery: string | null,
  cardLimit = MAX_CATALOG_REFERENCE_PRODUCTS,
): ShopAssistantReply {
  const products = (reply.products ?? []).slice(0, cardLimit);
  const total = catalogProductCount(reply);
  const label = storefrontQuery && productCatalogLabel(storefrontQuery);
  const storeUrl = storefrontQuery ? catalogStoreSearchUrl(storefrontQuery) : null;
  const storeLine = storeUrl ? `🛍️ Encuentra los productos de ${label} disponibles en nuestra tienda virtual:\n👉 ${storeUrl}\n\n` : "";
  const referenceLine = products.length
    ? `📸 Te compartí ${products.length} opciones referenciales.`
    : "🔎 Revisa las opciones disponibles directamente en la tienda virtual.";
  const completeCatalogQuestion = storeUrl && total !== null && total > MAX_CATALOG_REFERENCE_PRODUCTS
    ? `\n\nTenemos ${total} productos relacionados. ¿Deseas que te envíe el catálogo completo en PDF?`
    : "";

  const availabilityNote = unavailableQuery
    ? `No tenemos una opción disponible que cumpla exactamente con ${productCatalogLabel(unavailableQuery)}. `
    : "";
  return {
    ...reply,
    products: products.length ? products : undefined,
    text: `${availabilityNote}${storeLine}${referenceLine}${completeCatalogQuestion}`,
    quickActions: storeUrl ? [
      { label: `🛍️ Ver ${label}`, href: storeUrl, accent: true },
    ] : undefined,
    channelActions: undefined,
    meta: { intent: "catalog-discovery", usedOllama: false },
  };
}

export const whatsappContact = "Para atención por WhatsApp: Kimberlin (mayor y cajón) 952 778 675; Leydy (ventas por unidad) 902 567 545.";
export const warrantyCoverage = "Garantía por falla de fábrica: 30 días o más, según la marca.";

function paymentAndAdvisorReply(messengerUrl: string, handoff = false): ShopAssistantReply {
  return {
    text: paymentMethods + " " + (handoff
      ? "Un asesor continuará la atención para confirmar tu pedido."
      : "Si deseas confirmar tu pedido, puedes solicitar atención de un asesor."),
    quickActions: [contactAction(messengerUrl)],
    meta: { intent: "payment", usedOllama: false, ...(handoff ? { handoffAfterReply: true } : {}) },
  };
}

function isProductInterestMessage(message: string) {
  const text = normalizeAssistantText(message);
  return /\b(me interesa|me interesan|lo quiero|la quiero|los quiero|las quiero|quiero ese|quiero esa|dame ese|dame esa|voy a llevar|lo llevare|comprar ese|comprar esa)\b/.test(text);
}

function isWarrantyQuestion(message: string) {
  return /\bgarantia(?:s)?\b/.test(normalizeAssistantText(message));
}

function warrantyReply(): ShopAssistantReply {
  return {
    text: "✅ Sí, todos nuestros productos cuentan con garantía por falla de fábrica.\n\n🛡️ Políticas de garantía\n⏳ " + warrantyCoverage + "\n🚫 No cubre daños por mal uso o manipulación.\n🧾 Es necesario presentar el comprobante de compra.\n🕘 Atención de garantías: lunes a viernes, de 9:00 a. m. a 5:00 p. m.\n🔄 No realizamos devoluciones de dinero; únicamente cambios por garantía aprobada.\n\n🙏 Muchas gracias por su preferencia.",
    meta: { intent: "warranty", usedOllama: false },
  };
}

function lastAssistantMessageMatchesWarrantyPolicy(
  recentMessages: SuperBotInput["recentMessages"],
) {
  const lastAssistantMessage = [...(recentMessages ?? [])]
    .reverse()
    .find((message) => message.role === "assistant");
  return Boolean(
    lastAssistantMessage
    && /garantia.*falla.*fabrica/.test(normalizeAssistantText(lastAssistantMessage.text)),
  );
}

/** A short duration question is meaningful only in the context of the policy
 * the bot just sent. Keep it deterministic so it cannot turn into an
 * unrelated product search when the customer says, for example, "¿Solo 30
 * días?". */
function isWarrantyDurationFollowUp(input: SuperBotInput) {
  const text = normalizeAssistantText(input.message);
  return lastAssistantMessageMatchesWarrantyPolicy(input.recentMessages)
    && /\b(?:solo|solamente|apenas|nomas)\b/.test(text)
    && /\b(?:30|treinta)\s*dias?\b/.test(text);
}

function warrantyDurationFollowUpReply(): ShopAssistantReply {
  return {
    text: "Entendemos tu preocupación. Los 30 días son el plazo mínimo de garantía por falla de fábrica; algunas marcas ofrecen una cobertura mayor. Si nos indicas el producto o la marca, revisamos la garantía que le corresponde. Recuerda conservar tu comprobante de compra.",
    meta: { intent: "warranty-duration-follow-up", usedOllama: false },
  };
}

/**
 * Product facts live in the card. Keep the accompanying copy intentionally
 * short, whether it came directly from the deterministic catalogue service
 * or was later refined by the optional live model.
 */
function makeProductReplyVisualFirst(reply: ShopAssistantReply): ShopAssistantReply {
  if (!reply.products?.length) return reply;
  // A catalogue discovery reply carries the filtered-store URL, the exact
  // reference count and (only when useful) the PDF question. It is already
  // purpose-written for delivery after the images.
  if (reply.meta?.intent === "catalog-discovery" || reply.meta?.intent === "catalog-pdf") return reply;
  // A numeric catalogue miss has a deliberately written explanation and a
  // price list of verified alternatives; the generic visual prompt would
  // hide both facts after the product images.
  if (reply.meta?.intent === "catalog-alternatives") return reply;
  // An image-match card must explicitly confirm what was recognized; replacing
  // it with a generic visual prompt makes the customer unsure whether their
  // photo was actually understood.
  if (reply.meta?.intent === "image-match") return reply;
  // A product card paired with a server-calculated quantity quote is not a
  // discovery carousel. Its amount, wholesale threshold, and total must stay
  // visible verbatim; replacing it with the generic visual-card prompt loses
  // the answer the customer explicitly requested.
  if (
    reply.contextProductCode &&
    /\b(?:total estimado|aplica mayorista|para mayorista necesitas|precio unitario)\b/i.test(reply.text)
  ) return reply;
  // Delivery is a separate service fact: product cards should not erase the
  // instruction that an adviser calculates the destination-specific cost.
  if (/\b(?:delivery|envios?)\b.*\basesor\b/i.test(reply.text)) return reply;
  // The catalogue service has already calculated this exact count. Keep it
  // intact instead of replacing it with generic prose after visual cards.
  if (/^(?:Tenemos \d+ productos(?: [^.]+)? en stock\. ¿Quieres ver el catálogo completo\?|Aquí van \d+ más\. ¿Quieres ver el siguiente lote\?)$/.test(reply.text)) return reply;
  const hasMore = reply.channelActions?.some((action) => action.kind === "show-more");
  return {
    ...reply,
    text: hasMore ? "Mira las opciones. ¿Cuál buscas o quieres ver más?" : "Mira las opciones. ¿Cuál buscas?",
  };
}

function wantsAllShownProducts(input: SuperBotInput) {
  if (!input.shownProductCodes?.length) return false;
  if (!/^(si|claro|dale|ok|okay|de acuerdo|quiero verlos|si quiero verlos)([!. ]|$)/.test(normalizeAssistantText(input.message))) return false;
  const lastTurn = input.recentMessages?.findLast(message => message.text.trim());
  return lastTurn?.role === "assistant" && /quieres ver el siguiente lote/.test(normalizeAssistantText(lastTurn.text));
}

function catalogPdfReply(
  request: CatalogRequest,
  catalog: GeneratedCatalogPdfBundle,
): ShopAssistantReply {
  const documents = catalog.documents.map((document) => ({
    deliveryKey: `catalog:${document.filename}`,
    filename: document.filename,
    mimeType: "application/pdf" as const,
    sizeBytes: document.sizeBytes,
    url: document.absoluteUrl,
  }));
  const firstDocument = documents[0];
  if (!firstDocument) throw new Error("El catálogo no contiene documentos para entregar.");
  const text = request.source === "security-camera-purchase"
    ? documents.length === 1
      ? `¡Por supuesto! Te comparto el catálogo completo de cámaras de seguridad (${catalog.productCount} productos): ${firstDocument.url}`
      : `¡Por supuesto! Te comparto el catálogo completo de cámaras de seguridad (${catalog.productCount} productos) en ${documents.length} PDFs. Te los envío en orden.`
    : documents.length === 1
    ? `Aquí tienes el PDF ${request.title.toLowerCase()} (${catalog.productCount} productos): ${firstDocument.url}`
    : `Preparé ${request.title.toLowerCase()} completo (${catalog.productCount} productos) en ${documents.length} PDFs. Te los envío en orden.`;

  return {
    text: `${text}`,
    // Keep the first document for legacy channels, but `documents` is the
    // complete contract used by all live adapters.
    document: firstDocument,
    documents,
    quickActions: [
      { label: documents.length === 1 ? "Abrir PDF" : "Abrir primera parte", href: firstDocument.url, accent: true },
      { label: "Ver tienda virtual", href: VIRTUAL_STORE_URL },
    ],
    meta: { intent: "catalog-pdf", usedOllama: false },
  };
}

function isSimpleGreeting(message: string) {
  return /^(hola|ola|hey|buenos dias|buenas tardes|buenas noches|buen dia)$/.test(normalizeAssistantText(message));
}

function continuationTopic(input: SuperBotInput) {
  const irrelevant = new Set(["garantia", "delivery", "envio", "envios", "horario", "pago", "pagos", "asesor", "asesora", "gracias"]);
  for (const message of [...(input.recentMessages ?? [])].reverse()) {
    if (message.role !== "user") continue;
    const catalogRequest = parseCatalogRequest(message.text);
    const terms = catalogRequest?.terms ?? productQueryTerms(message.text);
    const meaningful = terms.filter((term) => !irrelevant.has(term));
    if (meaningful.length) return meaningful.slice(0, 5);
  }
  return null;
}

function continuationGreetingReply(input: SuperBotInput): ShopAssistantReply | null {
  if (!isSimpleGreeting(input.message)) return null;
  const topic = continuationTopic(input);
  if (!topic) return null;
  return {
    text: `👋 ¡Hola! ¿Quieres continuar con la consulta de ${productCatalogLabel(topic.join(" "))}?`,
    meta: { intent: "continuation", usedOllama: false },
  };
}

function confirmedCatalogRequest(input: SuperBotInput) {
  const answer = normalizeAssistantText(input.message);
  if (!/^(?:(?:si|claro|dale|ok|okay|de acuerdo)(?: por favor)?|(?:si )?(?:(?:enviame|mandame|pasame|quiero) )?(?:el |en )?pdf(?: por favor| porfa)?|si enviamelo)$/.test(answer)) return null;
  const history = input.recentMessages ?? [];
  const offerIndex = history.findLastIndex(message => message.text.trim());
  if (offerIndex < 0 || history[offerIndex].role !== "assistant") return null;
  const offer = history[offerIndex].text;
  if (!/deseas que te envie el catalogo completo en pdf/.test(normalizeAssistantText(offer))) return null;
  // Our own filtered-store link retains the exact scope even if older turns have expired.
  const link = offer.match(/https:\/\/tiendavirtualsuper\.com\/\?q=([^\s&]+)&inStock=1/i);
  const scope = link && new URLSearchParams("q=" + link[1]).get("q");
  if (scope) return parseCatalogRequest("catálogo de " + scope);
  for (const message of history.slice(0, offerIndex).reverse()) {
    if (message.role !== "user") continue;
    const request = parseCatalogRequest(message.text)
      ?? parseAiRobotCatalogRequest(message.text)
      ?? parseSecurityCameraPurchaseCatalogRequest(message.text);
    if (request) return request;
  }
  return null;
}

function catalogPdfFallback(error: unknown, storefrontQuery: string | null): ShopAssistantReply {
  const storeUrl = storefrontQuery ? catalogStoreSearchUrl(storefrontQuery) : null;
  const text = error instanceof CatalogPdfImageCoverageError || error instanceof CatalogPdfProductCoverageError
    ? "No pude preparar un PDF completo porque falta una foto verificable o cambió un producto del catálogo."
    : error instanceof CatalogPdfSizeLimitError
      ? "No pude preparar una de las partes del catálogo dentro del tamaño permitido."
      : "No pude preparar el catálogo solicitado como PDF.";

  return {
    text: storeUrl ? `${text} Puedes revisarlo en la tienda virtual: ${storeUrl}` : text,
    quickActions: storeUrl ? [
      { label: "Ver tienda virtual", href: storeUrl, accent: true },
    ] : undefined,
    meta: { intent: "catalog-link", usedOllama: false },
  };
}

function relaxedNumericCatalogTerms(request: CatalogRequest) {
  const relaxedTerms = request.terms.filter((term) => !/^\d+(?:[.,]\d+)?w(?:h)?$/i.test(term));
  return relaxedTerms.length && relaxedTerms.length < request.terms.length ? relaxedTerms : null;
}

function hasAnyIntent(text: string, terms: string[]) {
  return terms.some((term) => text.includes(term));
}

// A private suggestion also needs grounding when no product card matches.
// Keep service facts shared with the store and avoid generating catalog PDFs.
export async function reviewFacts(input: Parameters<typeof answerShopAssistant>[0] & { allProductPhotos?: boolean }): Promise<ShopAssistantReply> {
  const text = normalizeAssistantText(input.message);
  if (isSimpleGreeting(input.message) || /^(buenas|hol[ai]+|saludos)$/.test(text)) {
    return { meta: { intent: "welcome" }, text: "¡Hola! Soy Superbot de Importaciones Super. ¿Qué producto buscas?" };
  }
  if (/^(muchas |mil )?gracias( por (todo|la (ayuda|informacion)))?$/.test(text)) {
    return { meta: { intent: "thanks" }, text: "¡Con gusto! Si necesitas algo más, aquí estamos." };
  }
  if (/^(ok|okay|listo|perfecto|entendido|de acuerdo|dale)$/.test(text)) {
    return { meta: { intent: "acknowledgment" }, text: "¡Perfecto! Si necesitas otro detalle, avísame." };
  }
  if (text.startsWith("el cliente compartio ")) {
    return { meta: { intent: "attachment" }, text: "Gracias por enviarlo. ¿Qué te gustaría que revisemos?" };
  }
  if (/\b(pague|ya pague|pago realizado|comprobante|voucher|ya transferi|devolucion|reembolso)\b/.test(text)) {
    return { meta: { intent: "payment" }, text: "Gracias por avisarnos. Permíteme revisar los detalles antes de confirmarte." };
  }
  if (isStoreHoursQuestion(text)) {
    const hours = await readSupportHours();
    return { meta: { intent: "hours" }, text: storeHoursAnswer(text, hours?.trim() || DEFAULT_STORE_HOURS) };
  }
  const service = serviceReply(input.message, PUBLIC_MESSENGER_URL);
  if (service?.meta?.intent === "human-assistance") {
    return { meta: { intent: "human-assistance" }, text: "Con gusto te atiendo por aquí. ¿Qué necesitas revisar?" };
  }
  if (service && ["shipping", "location"].includes(service.meta?.intent ?? "")) return service;
  if (input.allProductPhotos) {
    const { productGallery } = await import("./astra-gallery");
    const gallery = await productGallery(input.message, undefined, undefined, input.recentMessages);
    if (gallery) return gallery;
  }
  const facts = await answerShopAssistant(input);
  if (facts.meta?.requiresAdvisor || facts.text.trim()) return facts;
  if (service && !service.meta?.requiresAdvisor) return service;
  // Allow a clarification without giving the model any unverified commercial facts.
  return { meta: { intent: "clarification" }, text: "¿Me das un detalle más para ayudarte? Si consultas por un producto, dime su nombre o código." };
}

function serviceReply(message: string, messengerUrl: string): ShopAssistantReply | null {
  const text = normalizeAssistantText(message);

  if (/^(hola|ola|hey|buenos dias|buenas tardes|buenas noches|buen dia)$/.test(text)) {
    return {
      text: "¡Hola! Soy Superbot de Importaciones Super. ¿Qué producto buscas?",
      quickActions: [
        { label: "Explorar catálogo", href: "/?focus=search", accent: true },
        { label: "Ver ofertas", href: "/?featured=1" },
      ],
      suggestedPrompts: ["Busca un producto", "¿Qué ofertas hay?", "¿Cómo hago mi pedido?"],
      meta: { intent: "welcome", usedOllama: false },
    };
  }

  if (hasAnyIntent(text, ["ubicacion", "direccion", "donde estan", "donde queda", "como llego", "mapa"])) {
    return {
      text: "Nuestra tienda está en Av. Abancay 752, Cercado de Lima. Ubicación: https://www.google.com/maps/search/?api=1&query=Avenida+Abancay+752%2C+Centro+de+Lima",
      quickActions: [contactAction(messengerUrl)],
      meta: { intent: "location", usedOllama: false },
    };
  }

  if (hasAnyIntent(text, ["envio", "envios", "delivery", "entrega", "despacho", "shalom", "provincia", "agencia"])) {
    return {
      text: "Hacemos envíos a todo el Perú. En Lima también coordinamos delivery; el costo y la cobertura se confirman antes del pago.",
      quickActions: [contactAction(messengerUrl)],
      meta: { intent: "shipping", usedOllama: false },
    };
  }

  if (/^(?:ya )?(?:(?:te |les )?(?:yapee|yapie|plinee|plinie)|(?:pague|transferi|hice (?:el|mi) pago)(?: (?:por|con|via) (?:yape|plin))?)$/.test(text)) {
    return { meta: { intent: "payment" }, text: reportedPayment };
  }
  if (hasAnyIntent(text, ["pago", "pagos", "pagar", "transferencia", "yape", "plin", "deposito", "banco"])) {
    return paymentAndAdvisorReply(messengerUrl);
  }

  if (hasAnyIntent(text, ["whatsapp", "wsp", "wasap", "whatsap"])) {
    return {
      text: whatsappContact,
      meta: { intent: "whatsapp-contact", usedOllama: false },
    };
  }

  if (isHumanAssistanceRequest(message)) {
    return {
      text: "Claro. Un asesor puede continuar contigo por Messenger.",
      quickActions: [contactAction(messengerUrl)],
      meta: { intent: "human-assistance", usedOllama: false },
    };
  }

  return null;
}

export function isHumanAssistanceRequest(message: string) {
  const text = normalizeAssistantText(message);
  const person = "(?:asesor[ae]?|humano|persona|representante|vendedor[ae]?)";
  if (new RegExp(`\\bno (?:quiero|necesito|deseo|busco)\\b[^.!?;]{0,60}\\b${person}\\b`).test(text)) return false;
  return new RegExp(`^(?:un |una )?${person}(?: por favor)?[.!?]*$`).test(text)
    || new RegExp(`\\b(?:hablar|conversar|comunicarme|contactar|contactarme|pasame|pasenme|derivame|necesito|quiero|busco|atienda|atenderme)\\b[^.!?;]{0,60}\\b${person}\\b`).test(text)
    || /\batencion (?:humana|personalizada)\b/.test(text);
}

function pendingAdvisorReply(intent: "attachment-human-assistance" | "human-assistance"): ShopAssistantReply {
  const attachment = intent === "attachment-human-assistance";
  return {
    // Unclear attachments can be clarified. An explicit request for a person
    // is acknowledged first, then the bridge pauses and assigns the chat.
    text: attachment
      ? attachmentFallbackText
      : "👤 Claro, te derivo a un asesor para que continúe con tu consulta.",
    meta: { intent, usedOllama: false, ...(!attachment ? { handoffAfterReply: true } : {}) },
  };
}

function imageMatchReply(match: SimulatorImageMatch): ShopAssistantReply {
  if (match.status === "matched" && match.product && match.productIsSellable) {
    const product = match.product;
    const facts = [
      `Identifiqué ${product.name}. Código: ${product.code}.`,
      `Precio por unidad: ${product.unitPrice}.`,
      product.wholesalePrice ? `Por mayor: ${product.wholesalePrice} por unidad, desde ${product.wholesaleMinQty} unidades.` : null,
      product.boxPrice && product.unitsPerBox ? `Caja de ${product.unitsPerBox} unidades: ${product.boxPrice}.` : null,
      `Stock registrado: ${product.stockUnits} unidades.`,
      product.brand ? `Marca: ${product.brand}.` : null,
      product.description?.trim() && product.description.trim() !== product.name.trim() ? product.description.trim() : null,
      product.technicalSpecs?.trim() ? `Características:\n${product.technicalSpecs.trim()}` : null,
      `Ficha del producto: https://tiendavirtualsuper.com/producto/${encodeURIComponent(product.slug)}`,
      "¿Cuántas unidades necesitas?",
    ].filter(Boolean);
    return {
      text: facts.join("\n\n"),
      products: [product],
      contextProductCode: product.code,
      meta: { intent: "image-match", usedOllama: false },
    };
  }

  if (match.status === "matched" && match.product) {
    return {
      text: `Identifiqué ${match.product.name} (${match.product.code}). ${match.product.stockUnits <= 0 ? "Actualmente está agotado." : "Actualmente no está disponible para venta."} ¿Quieres que busquemos una alternativa?`,
      contextProductCode: match.product.code,
      meta: { intent: "image-match-unavailable", usedOllama: false },
    };
  }

  return {
    text: simulatorImageMatchFallbackText(match.status),
    meta: { intent: "image-match-unmatched", usedOllama: false },
  };
}

function isAttachmentOnlyMessage(message: string) {
  const normalized = normalizeAssistantText(message);
  return !normalized || /^(imagen|foto|archivo|adjunto|media|documento|video|audio)$/.test(normalized);
}

/**
 * The only customer-response core. It reads commercial facts from the
 * verified catalog first and has no knowledge of phone numbers, provider
 * APIs, delivery queues, or channel-specific credentials. Web, Messenger and
 * other adapters can therefore use the exact same decision path.
 */
export function createSuperBotService(dependencies: SuperBotDependencies = {}) {
  const getShopAssistantReply = dependencies.answerShopAssistant ?? answerShopAssistant;
  const resolveStorefrontQuery = dependencies.resolveStorefrontCatalogQuery ?? resolveStorefrontCatalogQuery;
  const verifiedStorefrontQuery = (query: string) => resolveStorefrontQuery(query).catch(() => null);
  const composeLiveReply = dependencies.composeLiveReply ?? composeLiveSuperBotReply;
  const createCatalogPdfBundle: (request: CatalogRequest, options?: { maxBytes?: number }) => Promise<GeneratedCatalogPdfBundle> = dependencies.generateCatalogPdfBundle
    ?? (dependencies.generateCatalogPdf
      ? async (request: CatalogRequest, options?: { maxBytes?: number }) => {
        const document = await dependencies.generateCatalogPdf!(request);
        if (options?.maxBytes && document.sizeBytes > options.maxBytes) {
          throw new CatalogPdfSizeLimitError();
        }
        return { documents: [document], productCount: document.productCount };
      }
      : generateCatalogPdfBundle);
  const getMessengerUrl = dependencies.getMessengerUrl ?? getConfiguredMessengerUrl;
  const getSupportHours = dependencies.getSupportHours ?? readSupportHours;
  const hours = async () => (await getSupportHours().catch(() => null))?.trim() || DEFAULT_STORE_HOURS;
  const matchProductImage = dependencies.matchProductImage
    ?? ((imageDataUrl: string, context?: Pick<SuperBotInput, "message" | "recentMessages">) =>
      matchSimulatorProductImage(imageDataUrl, { enabled: isSuperBotLiveAiEnabled(), model: liveSuperBotModel(), context }));

  const finalizeReply = async (input: SuperBotInput, verifiedReply: ShopAssistantReply) => {
    const addFirstContactWelcome = async (reply: ShopAssistantReply): Promise<ShopAssistantReply> => {
      if (!input.isFirstContact || reply.meta?.intent === "initial-welcome") return reply;
      const welcome = initialWelcomeText(await hours());
      // A generic catalogue opening is already completely covered by the
      // approved first-contact message, so do not repeat its links.
      if (reply.meta?.intent === "catalog-link") return { ...reply, text: welcome };
      return { ...reply, prelude: welcome };
    };
    // Clarification is a decision, not wording for a model to turn back into
    // an assumed selection. No images, prices, or catalogue prompt precede it.
    if (verifiedReply.meta?.intent === "product_type_clarification" || verifiedReply.meta?.intent === "product_clarification") return addFirstContactWelcome(verifiedReply);
    // A uniquely identified product already answers "which one". Preserve
    // its verified answer instead of reopening discovery in the visual layer.
    if (verifiedReply.meta?.intent === "product-detail" && verifiedReply.products?.length) return addFirstContactWelcome(verifiedReply);
    if (verifiedReply.contextProductCode && verifiedReply.products?.length === 1) return addFirstContactWelcome(verifiedReply);
    // Explicit prices and selected-product details must remain visible in
    // text; Messenger sends the product photo without the web card fields.
    if (verifiedReply.products?.length && verifiedReply.contextProductCode &&
        (isProductPriceQuestion(input.message) || verifiedReply.meta?.intent === "product-detail")) {
      return addFirstContactWelcome(verifiedReply);
    }
    // Stock evidence and the distinction between the requested item and an
    // alternative must survive both visual formatting and AI wording.
    if (verifiedReply.meta?.intent === "product-unavailable" || verifiedReply.meta?.intent === "exact-model") return addFirstContactWelcome(verifiedReply);
    const visualReply = makeProductReplyVisualFirst(verifiedReply);
    // A request for the general catalogue has an explicitly approved greeting
    // and two navigation links. Letting a language model rewrite it could
    // remove either link or the required short greeting, so deliver it as-is.
    if (["image-match", "image-match-unmatched", "image-match-unavailable", "catalog-link", "catalog-discovery", "catalog-pdf", "catalog-alternatives", "warranty", "warranty-duration-follow-up", "continuation", "initial-welcome"].includes(visualReply.meta?.intent ?? "")) return addFirstContactWelcome(visualReply);
    // Delivery pricing is deliberately assigned to a human adviser. A wording
    // model must not weaken or contradict that policy after the verified
    // catalog has found the requested product.
    if (
      visualReply.products?.length &&
      /\b(envio|envios|delivery|entrega|despacho|shalom|provincia|agencia)\b/.test(normalizeAssistantText(input.message))
    ) return addFirstContactWelcome(visualReply);
    try {
      const composed = await composeLiveReply({
        message: input.message,
        recentMessages: input.recentMessages,
        isFirstContact: input.isFirstContact,
        verifiedReply: visualReply,
      });
      const visualComposed = makeProductReplyVisualFirst(composed);
      return /^(?:Tenemos \d+ productos(?: [^.]+)? en stock\. ¿Quieres ver el catálogo completo\?|Aquí van \d+ más\. ¿Quieres ver el siguiente lote\?)$/.test(visualReply.text)
        ? addFirstContactWelcome({ ...visualComposed, text: visualReply.text })
        : addFirstContactWelcome(visualComposed);
    } catch {
      // A model or integration failure must never replace verified catalog data.
      return addFirstContactWelcome(visualReply);
    }
  };

  return async function answerSuperBot(input: SuperBotInput): Promise<ShopAssistantReply> {
    if (isHumanAssistanceRequest(input.message)) return pendingAdvisorReply("human-assistance");
    if (typeof input.messengerCorrection === "object") {
      const { text, photoCode } = input.messengerCorrection;
      const meta = { intent: "exact-model", usedOllama: false };
      if (!photoCode) return finalizeReply(input, { text, meta });
      // Only a request for the alternative's picture can select its card.
      const details = await getShopAssistantReply({ message: photoCode, productContextCode: photoCode });
      const card = details.products?.find(p => p.code === photoCode && p.stockUnits > 0 &&
        p.unitPriceValue > 0 && (p.outboundImageUrl || p.imageUrl));
      return finalizeReply(input, card
        ? { text, products: [card], contextProductCode: photoCode, meta }
        : { text: "Por ahora no pude recuperar la foto de esa alternativa. ¿Quieres que la revise un asesor?", meta });
    }
    if (input.messengerCorrection) {
      const text = input.messengerCorrection === "acknowledge" ? "¡Gracias! 😊"
        : input.messengerCorrection === "remind" ? "Para revisar el precio, ¿buscas el robot de compañía o el dispensador de alimento?"
        : PET_QUESTION;
      return finalizeReply(input, { text, meta: { intent: "product_type_clarification", usedOllama: false } });
    }
    if (/^(?:es )?(?:un )?foco camara$/.test(normalizeProductQuery(input.message))) {
      // The customer has named the type, even when the preceding photo was ambiguous.
      const reply = await getShopAssistantReply({ message: "foco camara" });
      if (reply.products?.length) {
        const options = reply.products.map(product => `${product.name} — ${product.unitPrice}`);
        return finalizeReply(input, { ...reply, text: `Estas son las cámaras tipo foco disponibles:\n${options.join("\n")}\n¿Cuál te interesa?`, meta: { intent: "product-detail" } });
      }
      if (reply.text) return finalizeReply(input, reply);
      return finalizeReply(input, { text: "Entendí que buscas una cámara tipo foco. Por ahora no pude confirmar modelos disponibles.", meta: { intent: "product-unavailable" } });
    }
    if (input.imageDataUrl) {
      // The visual matcher only returns a catalog card after local candidate
      // validation. An uncertain match never becomes an invented product.
      const match = await matchProductImage(input.imageDataUrl, { message: input.message, recentMessages: input.recentMessages });
      console.info("[SUPER_BOT_IMAGE_MATCH]", { status: match.status, reason: match.reason, confidence: match.confidence ?? null });
      if (isProductPriceQuestion(input.message) && match.status === "matched" && match.product && match.productIsSellable) {
        return finalizeReply(input, await getShopAssistantReply({ ...input, productContextCode: match.product.code }));
      }
      return finalizeReply(input, imageMatchReply(match));
    }

    if (input.hasAttachments && isProductPriceQuestion(input.message)) {
      return { text: unreadableImagePriceText, meta: { intent: "image-match-unavailable" } };
    }

    if (input.hasAttachments && isAttachmentOnlyMessage(input.message)) {
      return pendingAdvisorReply("attachment-human-assistance");
    }

    if (input.isFirstContact && isSimpleGreeting(input.message)) {
      return { text: initialWelcomeText(await hours()), meta: { intent: "initial-welcome", usedOllama: false } };
    }

    // Warranty always refers to the item the customer is discussing. It is a
    // store policy, not a fresh product discovery request, so never generate
    // product cards or offers from this turn.
    if (isWarrantyQuestion(input.message)) return finalizeReply(input, warrantyReply());

    if (isWarrantyDurationFollowUp(input)) {
      return finalizeReply(input, warrantyDurationFollowUpReply());
    }

    // Resolve hours before product discovery. The saved schedule takes priority
    // over both old conversation history and generated wording.
    const text = normalizeAssistantText(input.message);
    if (isStoreHoursQuestion(text)) {
      const [schedule, messengerUrl] = await Promise.all([hours(), getMessengerUrl().catch(() => PUBLIC_MESSENGER_URL)]);
      const greeting = input.isFirstContact ? "¡Hola! Soy Superbot de Importaciones Super. " : "";
      return {
        text: greeting + storeHoursAnswer(text, schedule),
        quickActions: [contactAction(messengerUrl)],
        meta: { intent: "hours", usedOllama: false },
      };
    }

    const continuation = continuationGreetingReply(input);
    if (continuation) return finalizeReply(input, continuation);

    // An affirmative reply to the bounded visual catalogue means “next page”,
    // not payment. The original search lives in trusted customer history and
    // shownProductCodes advances the page without relying on visible captions.
    const requestedPdf = confirmedCatalogRequest(input);
    if (!requestedPdf && wantsAllShownProducts(input)) {
      return finalizeReply(input, await getShopAssistantReply({
        ...input,
        message: "Muéstrame más opciones",
      }));
    }

    // A positive selection is the handoff moment. It is intentionally handled
    // before another catalogue lookup so a short "lo quiero" cannot repeat
    // cards instead of explaining the available payment paths.
    if (isProductInterestMessage(input.message) && !isProductPriceQuestion(input.message)) {
      const messengerUrl = await getMessengerUrl().catch(() => PUBLIC_MESSENGER_URL);
      return paymentAndAdvisorReply(messengerUrl, true);
    }

    // A specific request always has priority over a generic catalogue link.
    // It returns a manifest-checked complete bundle; the bridge delivers each
    // part idempotently and never selects just the first document.
    // A named model and a price question take priority over the companion-robot family.
    const eilikPrice = /\b(?:eilik|elik|eilike)\b/.test(text) && /\b(?:precio|cuanto|cuesta|vale|costo)\b/.test(text)
      && !/\b(?:catalogo|robots|modelos|accesorios?|base|cargador|funda|repuesto)\b/.test(text);
    if (eilikPrice) {
      const query = input.message.replace(/\b(?:elik|eilike?)\b/i, "Eilik");
      const reply = await getShopAssistantReply({ ...input, message: query.replace(/\b(?:cu[aá]nto est[aá])\b/i, "precio"), recentMessages: [], shownProductCodes: [], productContextCode: null });
      if (reply.meta?.intent === "product-unavailable" || reply.products?.some(product => /\beilik\b/i.test(product.name))) return finalizeReply(input, reply);
      return { text: "Por ahora no pude confirmar el precio del robot Eilik en el catálogo.", meta: { intent: "product-unavailable" } };
    }

    const catalogMessage = customerSpelling(input.message);
    const allModels = normalizeAssistantText(catalogMessage).match(/^(?:(?:esos|estos|esas|estas) )?(?:son |estan )?todos los modelos de (.{1,100})$/);
    if (allModels) {
      const request = parseCatalogRequest("catálogo de " + allModels[1]);
      if (request) {
        const requestedQuery = request.terms.join(" ");
        const storefrontQuery = await verifiedStorefrontQuery(requestedQuery);
        const query = storefrontQuery ?? requestedQuery;
        const ids = await findAllCatalogProductIds(query);
        const models = await prisma.product.findMany({
          where: { id: { in: ids }, isVisible: true, stockUnits: { gt: 0 }, unitPrice: { gt: 0 } },
          select: { code: true, name: true }, orderBy: { name: "asc" },
        });
        const label = productCatalogLabel(query);
        if (!models.length) return { text: `Por ahora no encontré modelos de ${label} disponibles.`, meta: { intent: "product-unavailable" } };
        const list = models.slice(0, 8).map(p => p.name.includes(p.code) ? p.name : `${p.name} (${p.code})`).join("\n");
        const storeOffer = storefrontQuery ? `\n\n${catalogStoreSearchUrl(storefrontQuery)}\n¿Deseas que te envíe el catálogo completo en PDF?` : "";
        return { text: `Hay ${models.length} referencias de ${label} disponibles.\n${list}${storeOffer}`, meta: { intent: "catalog-discovery" } };
      }
    }
    const catalogRequest = parseCatalogRequest(catalogMessage)
      ?? parseAiRobotCatalogRequest(catalogMessage)
      ?? parseSecurityCameraPurchaseCatalogRequest(catalogMessage);
    if (requestedPdf) {
      try {
        return finalizeReply(input, catalogPdfReply(requestedPdf, await createCatalogPdfBundle(requestedPdf, {
          maxBytes: input.catalogPdfMaxBytes,
        })));
      } catch (error) {
        return finalizeReply(input, catalogPdfFallback(error, await verifiedStorefrontQuery(requestedPdf.terms.join(" "))));
      }
    }
    if (catalogRequest) {
      const requestedQuery = catalogRequest.terms.join(" ");
      let storefrontQuery = await verifiedStorefrontQuery(requestedQuery);
      const query = storefrontQuery ?? requestedQuery;
      let discovery = await getShopAssistantReply({ ...input, message: query, browsingCatalog: true });
      if (discovery.meta?.intent === "product_type_clarification" || discovery.searchClarification?.length) return finalizeReply(input, discovery);
      let unavailableQuery = null;
      // Keep the prior useful behaviour for measured catalogues: when the
      // exact wattage/capacity is not saleable, show grounded same-family
      // options instead of a dead-end link.
      if (!storefrontQuery && !discovery.products?.length) {
        const relaxedTerms = relaxedNumericCatalogTerms(catalogRequest);
        if (relaxedTerms) {
          const relaxedQuery = relaxedTerms.join(" ");
          const alternatives = await getShopAssistantReply({ ...input, message: relaxedQuery, browsingCatalog: true });
          if (alternatives.products?.length) {
            discovery = alternatives;
            unavailableQuery = query;
            storefrontQuery = await verifiedStorefrontQuery(relaxedQuery);
          }
        }
      }
      if (discovery.meta?.intent === "product-unavailable") return finalizeReply(input, discovery);
      if (!storefrontQuery && !discovery.products?.length) {
        return finalizeReply(input, {
          text: "No encontré opciones con esa búsqueda. ¿Me confirmas el tipo de producto, la marca o el modelo?",
          meta: { intent: "product_clarification", usedOllama: false },
        });
      }
      const preview = catalogDiscoveryReply(
        discovery,
        storefrontQuery,
        unavailableQuery,
        input.maxProductCards ?? MAX_CATALOG_REFERENCE_PRODUCTS,
      );
      if (catalogRequest.slug === "robots-ia" && preview.products?.length) {
        const prices = preview.products.map(product => `${product.name} — ${product.unitPrice}`).join("\n");
        try {
          const bundle = await createCatalogPdfBundle(catalogRequest, { maxBytes: input.catalogPdfMaxBytes });
          const pdf = catalogPdfReply(catalogRequest, bundle);
          return finalizeReply(input, { ...pdf, products: preview.products, text: `${prices}\n\n${pdf.text}` });
        } catch {
          // Keep the verified cards, prices and filtered store even if the PDF cannot be prepared.
          preview.text = `${prices}\n\n${preview.text}`;
        }
      }
      return finalizeReply(input, preview);
    }

    if (isCatalogLinkRequest(input.message)) {
      return finalizeReply(input, catalogLinkReply());
    }

    const catalogReply = await getShopAssistantReply(input);
    if (catalogReply.text.trim() || catalogReply.products?.length || catalogReply.searchClarification?.length) {
      return finalizeReply(input, catalogReply);
    }

    const messengerUrl = await getMessengerUrl().catch(() => PUBLIC_MESSENGER_URL);
    const knownServiceReply = serviceReply(input.message, messengerUrl);
    // Asking directly for a person is also an explicit handoff, not an
    // automatic acknowledgement that could leave the customer waiting.
    if (knownServiceReply?.meta?.intent === "human-assistance") {
      return pendingAdvisorReply("human-assistance");
    }
    if (knownServiceReply) return finalizeReply(input, knownServiceReply);

    return {
      text: "No pude identificar con seguridad qué producto buscas. Dime el nombre o código; si es uno de los que te mostré, indícame cuál.",
      meta: { intent: "product_clarification", usedOllama: false },
    };
  };
}

const answerWithDefaultService = createSuperBotService();

export function answerSuperBot(input: SuperBotInput): Promise<ShopAssistantReply> {
  return answerWithDefaultService(input);
}
