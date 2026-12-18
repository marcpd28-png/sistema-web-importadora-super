import { resolveCatalog } from "./astra-catalog-retrieval";
import { companionAnswer } from "./astra-catalog-context";
import { prisma } from "./prisma";
import { words, type AstraChannel, type Evidence, type Policy } from "./astra-policy";
import { protectedTurn, prepareDraft, type Context, type Services } from "./astra-decision";
import { cleanImage, downloadIncoming, transcribe } from "./astra-media-files";
import { ASSISTANT_PRODUCT_SELECT, mapAssistantProduct } from "./shop-assistant";
import { matchSimulatorProductImage } from "./super-bot-simulator-image-match";
import { liveSuperBotModel } from "./super-bot-model";
import type { ShopAssistantProductCard } from "./shop-assistant-types";
import type { Turn } from "./whatsapp-draft";

export type TurnMedia = { kind: "image" | "audio" | "multiple"; id: string };
type MediaTurn = Turn & { media: TurnMedia };
export type MediaContext = Context & { conversationId: string; messageId: string; source: Pick<MediaTurn, "id" | "media">; caption: string };

export function selectMedia(latest: Turn, previous: Turn[], policy: Policy, channel: AstraChannel): MediaTurn | undefined {
  if (channel === "WEB" || !policy.enabled) return;
  let turn = latest;
  if (!turn.media) {
    // A frequent pattern is a photo immediately followed by "¿precio?".
    if (!policy.history || !/^(?:y |el |su |tiene |tienen )?(?:precio|precios|costo|cuanto cuesta|cuanto esta|cuanto vale|cuanto sale|cuanto|stock|hay stock|disponible|disponibilidad|lo tienen|tienen|este|esta|info|informacion)(?: por favor| porfa)?$/.test(words(latest.content))) return;
    turn = previous[0];
    if (!turn || latest.createdAt.getTime() - turn.createdAt.getTime() > 180_000) return;
  }
  if (!turn.media || turn.senderType !== "CUSTOMER" || turn.direction !== "INBOUND" ||
    ["deleted", "failed"].includes(turn.status ?? "") || (turn.media.kind === "audio" && !policy.voice) ||
    (turn.media.kind === "image" && !policy.images)) return;
  return { ...turn, media: turn.media };
}

const digitWords: Record<string, string> = {
  cero: "0", uno: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9",
};
const letterWords: Record<string, string> = {
  be: "B", ce: "C", de: "D", efe: "F", ge: "G", hache: "H", jota: "J", ka: "K", ele: "L",
  eme: "M", ene: "N", pe: "P", erre: "R", ese: "S", te: "T", uve: "V", equis: "X", zeta: "Z",
};

export function normalizeDictation(text: string) {
  return text.replace(/\b(ene|eme|ele|equis|erre|uve|ese|efe|hache|jota|ka|ge|zeta|be|ce|de|pe|te|[a-z])[\s-]+((?:(?:cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|\d+)\b[\s,-]*){1,7})/gi,
    (raw: string, letter: string, sequence: string, index: number) => {
      const prefix = words(text.slice(0, index));
      if (/^(de|te|a|y|o|e|u)$/i.test(letter) && !/\b(codigo|referencia|modelo)$/.test(prefix)) return raw;
      const digits = words(sequence).split(" ").map(d => digitWords[d] ?? d).join("");
      if (digits.length < 2 || digits.length > 6) return raw;
      return (letterWords[letter.toLowerCase()] ?? letter.toUpperCase()) + digits + " ";
    }).trim();
}

export async function currentProduct(code: string, id?: string) {
  const item = await prisma.product.findFirst({
    where: { code: { equals: code, mode: "insensitive" }, ...(id ? { id } : {}), isVisible: true, unitPrice: { gt: 0 } },
    select: ASSISTANT_PRODUCT_SELECT,
  });
  if (!item) return null;
  const settings = await prisma.storeSettings.findUnique({ where: { id: 1 }, select: { currencySymbol: true } });
  return mapAssistantProduct(item, settings?.currencySymbol || "S/");
}

// Never ask the language model to invent the inventory, photo, or price for a match.
export function quoteMatch(product: ShopAssistantProductCard, evidence: Evidence, policy: Policy) {
  const stock = Math.max(0, product.stockUnits);
  const label = product.name.toLowerCase().includes(product.code.toLowerCase()) ? product.name : product.name + " (" + product.code + ")";
  const available = stock === 0 ? "Por ahora está agotado." :
    stock === 1 ? "Nos queda 1 unidad." : "Tenemos " + stock + " unidades en stock.";
  const more = policy.tone === "direct" ? "" : stock === 0
    ? (policy.tone === "formal" ? " ¿Le gustaría ver una alternativa?" : " ¿Quieres ver una alternativa?")
    : (policy.tone === "formal" ? " ¿Cuántas unidades necesita?" : " ¿Cuántas unidades necesitas?");
  const text = label + " · " + product.unitPrice + " por unidad. " + available;
  const photo = policy.matchPhoto && product.telegramImageUrl === "/api/telegram/product-image/" + encodeURIComponent(product.code)
    ? product.telegramImageUrl : null;
  return {
    status: 200 as const, text: text + (stock !== 1 && text.length + more.length <= 280 ? more : ""),
    evidence: { ...evidence, recognized: true, products: [{
      id: product.id, name: product.name, code: product.code, price: product.unitPrice, stock, photo,
    }] } satisfies Evidence,
  };
}

export const mediaServices = {
  download: downloadIncoming, transcribe, lookup: currentProduct,
  identify: async (bytes: Buffer, context: Pick<Context, "message" | "recentMessages">) =>
    matchSimulatorProductImage(await cleanImage(bytes), { model: liveSuperBotModel(), enabled: true, context }),
};

export async function prepareMediaDraft(input: MediaContext, policy: Policy, deps: Services, media = mediaServices) {
  const { channel, recentMessages, source } = input;
  const kind = source.media.kind;
  const voice = kind === "audio";
  const formal = policy.tone === "formal";
  const evidence: Evidence = {
    medium: kind === "multiple" ? undefined : kind,
    writer: voice ? "gpt-transcribe · Catálogo" : liveSuperBotModel() + " · Catálogo",
    history: recentMessages.length, products: [], reason: voice ? "Producto identificado en el audio" : "Producto identificado en la foto",
  };
  const ask = (reason: string, text?: string) => ({
    status: 200 as const, text: text || (formal ? "¿Podría indicarme el código o modelo del producto para verificar su precio y stock?"
      : "¿Me indicas el código o modelo del producto para confirmar el precio y el stock?"),
    evidence: { ...evidence, writer: "Solicitud de aclaración", reason },
  });
  if (channel === "WEB" || !policy.enabled || (voice ? !policy.voice : !policy.images)) {
    return { status: 422 as const, error: "El análisis está en pausa." };
  }
  if (kind === "multiple") return ask("Varios adjuntos en un mensaje", "¿Qué producto de los archivos te interesa consultar primero?");
  const caption = input.caption.startsWith("El cliente compartió ") ? "" : input.caption;
  const accompanying = source.id === input.messageId ? caption : [caption, input.message].filter(t => !t.startsWith("El cliente compartió ")).join(" ");
  const sensitive = (s: string) => /\b(pague|pagado|comprobante|voucher|transferi|reembolso|devolucion|ya deposite|yapee|reclamo|cancelar)\b/.test(words(s));
  if (sensitive(accompanying)) return ask("Revisión personal de la operación", "Gracias por avisarnos. Permíteme revisar los detalles antes de confirmar.");
  let bytes: Buffer;
  try {
    bytes = await media.download(input);
  } catch {
    return ask("Adjunto no disponible o de más de 12 MB", "¿Puedes reenviarlo o escribirme el nombre y modelo del producto?");
  }
  if (!voice) {
    let match;
    try {
      match = await media.identify(bytes, { message: accompanying || "Identificar el producto de la foto", recentMessages });
    } catch {
      return ask("Foto no legible");
    }
    if (match.status !== "matched" || !match.product || (match.confidence ?? 0) < 0.9) {
      return ask(match.status === "unavailable" ? "Análisis visual no disponible" : "Foto sin coincidencia única");
    }
    const fresh = await media.lookup(match.product.code, match.product.id);
    return fresh ? quoteMatch(fresh, evidence, policy) : ask("Producto sin ficha pública o precio confirmado");
  }
  let transcript: string;
  try {
    transcript = normalizeDictation(await media.transcribe(bytes));
  } catch {
    return ask("No se pudo transcribir el audio completo", "¿Podrías escribirme tu consulta o enviarme una nota de voz más breve?");
  }
  if (sensitive(transcript)) return ask("Operación en el audio pendiente de revisión", "Gracias por avisarnos. Permíteme revisar los detalles antes de confirmar.");
  const message = [transcript, accompanying].filter(Boolean).join(" ").slice(0, 600);
  const codes = [...new Set((message.toUpperCase().match(/\b[A-Z]{1,4}[-_]?\d{2,6}[A-Z]?\b/g) ?? []))];
  if (codes.length > 1) return ask("Varios modelos mencionados en el audio");
  if (codes.length === 1 && !protectedTurn(words(message))) {
    const exact = await media.lookup(codes[0]);
    if (exact) return quoteMatch(exact, evidence, policy);
  }
  const companions = !protectedTurn(words(message)) && await companionAnswer(message, policy);
  if (companions) {
    const cards = companions.facts.products ?? [];
    if (companions.facts.contextProductCode && cards.length === 1) {
      const fresh = await media.lookup(cards[0].code, cards[0].id);
      return fresh ? quoteMatch(fresh, evidence, policy) : ask("Sin precio o disponibilidad verificados");
    }
    return { status: 200 as const, text: companions.facts.text, evidence: {
      ...evidence, reason: "Audio · " + companions.reason, products: cards.map(c =>
        ({ name: c.name, code: c.code, price: c.unitPrice, stock: c.stockUnits, photo: null })),
    } };
  }
  // Do not mistake the first result or a related alternative for a positive identification.
  const facts = await deps.findFacts({ message, recentMessages, maxProductCards: 5 });
  if (facts.meta?.requiresAdvisor) return { status: 422 as const, error: "Revisión personal necesaria." };
  const only = facts.products?.length === 1 ? facts.products[0] : null;
  if (only && facts.contextProductCode === only.code && facts.meta?.intent === "product-detail" &&
    (!codes.length || words(only.name + " " + only.code).split(" ").includes(words(codes[0])))) {
    const fresh = await media.lookup(only.code, only.id);
    if (fresh) return quoteMatch(fresh, evidence, policy);
  }
  const interpreted = !protectedTurn(words(message)) && await resolveCatalog(message, facts, policy, recentMessages);
  if (interpreted) {
    const cards = interpreted.facts.products ?? [];
    if (interpreted.facts.contextProductCode && cards.length === 1) {
      return quoteMatch(cards[0], { ...evidence, reason: "Audio · " + interpreted.reason }, policy);
    }
    return { status: 200 as const, text: interpreted.facts.text, evidence: {
      ...evidence, reason: "Audio · " + interpreted.reason,
      products: cards.map((c, i) => ({ name: c.name, code: c.code, price: c.unitPrice, stock: c.stockUnits,
        photo: i < policy.photos && c.telegramImageUrl?.startsWith("/api/telegram/product-image/") ? c.telegramImageUrl : null })),
    } };
  }
  if (facts.products?.length || codes.length || facts.searchClarification?.length ||
      /clarification|unavailable/.test(facts.meta?.intent || "")) return ask("Audio sin un modelo único confirmado");
  // A question about opening hours or deliveries still uses the channel's normal rules.
  const result = await prepareDraft({ channel, message, recentMessages }, { ...deps, findFacts: async () => facts }, policy);
  if (result.status !== 200) return result;
  return { ...result, evidence: { ...result.evidence, medium: "audio" as const, reason: "Audio · " + result.evidence.reason } };
}
