import { normalizeProductQuery, productQueryTerms } from "./catalog-query";
import { hasPendingProductTypeClarification } from "./product-clarification";
import { prisma } from "./prisma";
import { ASSISTANT_PRODUCT_SELECT, type AssistantProductRecord } from "./shop-assistant";
import type { ShopAssistantReply } from "./shop-assistant-types";
import { createSuperBotService, type SuperBotInput } from "./super-bot";
import { composeLiveSuperBotReply } from "./super-bot-live-ai";
import { answerReference, clarifyOptions, filterDecorativeMatches, parseReference, pendingQuoteQuantity, restoreConversation, type StoredTurn } from "./web-assistant-context";
import { correctedWebMessage, interpretWebIntent, suggestedSearch, type IntentRequest, type WebIntent } from "./web-assistant-intent";
import { buildMessengerReferral } from "./messenger-url";
import { webShortcutReply } from "./web-assistant-shortcuts";
import { buildSellableProductWhere } from "./store-shared";
import { isStoreHoursQuestion } from "./store-hours";

type Dependencies = {
  answer: (input: SuperBotInput) => Promise<ShopAssistantReply>;
  infer: (request: IntentRequest) => Promise<WebIntent | null>;
  products: (codes: string[]) => Promise<{ records: AssistantProductRecord[]; currency: string }>;
};

const defaults: Dependencies = {
  answer: createSuperBotService({
    // Channel text composition only sees five cards. Preserve the complete
    // web list in its verified order, including positions 6 through 12.
    composeLiveReply: async input => (input.verifiedReply.products?.length ?? 0) > 5
      ? input.verifiedReply : composeLiveSuperBotReply(input),
  }),
  infer: interpretWebIntent,
  async products(codes) {
    const [records, settings] = await prisma.$transaction([
      prisma.product.findMany({
        where: { ...buildSellableProductWhere(), code: { in: codes, mode: "insensitive" } },
        select: ASSISTANT_PRODUCT_SELECT,
      }),
      prisma.storeSettings.findUnique({ where: { id: 1 }, select: { currencySymbol: true } }),
    ]);
    return { records, currency: settings?.currencySymbol ?? "S/" };
  },
};

export async function readWebTurns(sessionId?: string): Promise<StoredTurn[]> {
  if (!sessionId) return [];
  const rows = await prisma.shopAssistantLog.findMany({
    where: { sessionId, OR: [{ intent: null }, { intent: { notIn: ["web-contact", "web-human", "web-order", "web-voice", "web-call", "messenger-visit"] } }] },
    select: { userMessage: true, finalReply: true, replyPayload: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 12,
  });
  return rows.reverse();
}

function needsRecovery(reply: ShopAssistantReply) {
  return !reply.products?.length && !reply.searchClarification?.length &&
    (!reply.text.trim() || reply.meta?.intent === "product_clarification" ||
      /^no (?:pude identificar|encontr[eé] el producto|ubico el producto)/i.test(reply.text) ||
      (reply.meta?.intent === "product-unavailable" && /en nuestro cat[aá]logo/i.test(reply.text)));
}

const service = /\b(?:asesor[ae]?|persona|humano|reclamo|garantia|pagar|pago|pagos|envio|envios|delivery|entrega|agencia|pedido|horario|direccion|catalogo|pdf|devolucion|contacto|yape|plin|gracias|vendedor[ae]?|whatsapp|wsp|promociones|ofertas)\b/;

// Preserve punctuation, spaces and leading zeroes from the store. Normalizing
// the search first can collapse different variants into the same model.
export function webCodeRequest(message: string) {
  const trimmed = message.trim().replace(/^[¿?]+|[?]+$/g, "");
  const prefix = /^(?:precio (?:de |del )?)?c[oó]digo[\s:]+/i;
  const explicit = prefix.test(trimmed);
  const input = trimmed.replace(prefix, "");
  const units = input.match(/\s+(?:por |x\s*)?(\d+)\s*(?:unidades?|unidad|unds?|unids?|uds?)\.?$/i);
  const code = input.slice(0, units?.index).trim();
  if (!code || code.length > 64) return null;
  if (!explicit && !/^(?:\d{5,}|[a-z]+(?:-[a-z]+)*|(?=.*\d)(?!\d+$)[a-z0-9(){}./_ -]+)$/i.test(code)) return null;
  return { code, quantity: units ? Number(units[1]) : null };
}

// Only the storefront uses this adapter. Other channels retain their own
// history, handoff, catalog pagination and messaging contracts.
export async function answerWebAssistant(input: SuperBotInput & { messengerUrl?: string }, rows: StoredTurn[], dep: Dependencies = defaults) {
  const { history, memory } = restoreConversation(rows, input.recentMessages ?? [], input.message);
  const message = correctedWebMessage(input.message);
  const text = normalizeProductQuery(message);
  const codes = memory.options.map(p => p.code);
  const respond = (reply: ShopAssistantReply) => ({ reply, memory });
  const shortcut = webShortcutReply(message, buildMessengerReferral(input.messengerUrl, "asistente-web").href);
  if (shortcut) return respond(shortcut);
  if (isStoreHoursQuestion(text)) return respond(await dep.answer({ message, recentMessages: history }));
  const requested = webCodeRequest(input.message);
  if (requested && !/^x\d+$/i.test(input.message.trim())) {
    const { records, currency } = await dep.products([requested.code]);
    const item = records.find(p => p.code === requested.code) ?? (records.length === 1 ? records[0] : null);
    if (item) {
      const selection = { selected: item.code, options: [{ code: item.code, name: item.name }], quantity: null };
      return respond(answerReference(selection, null, requested.quantity, false, [item], currency));
    }
  }
  const lookup = (query: string, fresh = false) => dep.answer({
    message: query, recentMessages: fresh ? [] : history,
    maxProductCards: input.maxProductCards,
    productContextCode: fresh ? null : input.productContextCode,
    contextCategorySlug: fresh ? null : input.contextCategorySlug,
    // Only pagination needs the previous page in the shared search service.
    shownProductCodes: !fresh && /^(?:(?:si|ok|dale|claro)(?: por favor)?|(?:muestrame |ver |quiero )?(?:mas|otras)(?: opciones| modelos)?)$/.test(text) ? codes : [],
  });
  const resolve = async (position: number | null, quantity: number | null, cheaper = false) => {
    if (!cheaper && (position === null ? !memory.selected : !memory.options[position - 1])) return clarifyOptions(memory);
    const { records, currency } = await dep.products(codes);
    return answerReference(memory, position, quantity, cheaper, records, currency);
  };
  const protectedTurn = service.test(text) || /^(?:hola|buenas|buenos dias|si|si por favor|ok|dale|no|claro|lo quiero|mas|ver mas|mas opciones)$/.test(text)
    || hasPendingProductTypeClarification(history) || /ind[ií]came el distrito o ciudad/i.test(history.at(-1)?.text ?? "");
  const reference = parseReference(message, memory);
  if (memory.selected && rows.at(-1)?.finalReply?.startsWith("¿Te refieres a ") && /^(?:si|si por favor|claro|exacto|correcto)$/.test(text)) {
    return respond(await resolve(null, null));
  }
  if (!protectedTurn && codes.length && reference) {
    if (reference.kind === "ambiguous") return respond(clarifyOptions(memory));
    return respond(reference.kind === "cheaper"
      ? await resolve(null, reference.quantity, true)
      : await resolve(reference.position, reference.quantity ?? (reference.position !== null
        ? pendingQuoteQuantity(rows.at(-1), memory) : null)));
  }
  if (!protectedTurn && !codes.length && reference?.kind === "reference" &&
      (reference.position !== null || reference.quantity !== null) && !/^\d+$/.test(text)) {
    return respond(clarifyOptions(memory));
  }

  const explicitCode = /\b(?:[a-z]+-?\d{2,}[a-z]*|\d{2,}-\d{2,})\b/i.test(message);
  const canInterpret = !protectedTurn && !explicitCode && !reference && text.length >= 3 && text.length <= 360;
  const infer = async (retry: boolean) => {
    const result = await dep.infer({ message, history, options: memory.options, selected: memory.selected, retry }).catch(() => null);
    return result && result.confidence >= 0.9 ? result : null;
  };
  const intent = canInterpret ? await infer(false) : null;
  if (intent && codes.length && !/\b(?:nuevo|nueva|tambien|ahora|cambio|busco otro|ademas)\b/.test(text)) {
    if (intent.kind === "ambiguous") return respond(clarifyOptions(memory));
    if (intent.kind === "cheaper") return respond(await resolve(null, memory.quantity, true));
    if (intent.kind === "reference" && intent.position !== null) {
      const candidate = memory.options[intent.position - 1];
      // A numeric model constraint must exist on the chosen card.
      const words = normalizeProductQuery((candidate?.name ?? "") + " " + (candidate?.code ?? "")).split(" ");
      if (candidate && (text.match(/\b\w*\d\w*\b/g) ?? []).every(token => words.includes(token))) {
        return respond(await resolve(intent.position, null));
      }
    }
  }
  const suggestion = suggestedSearch(message, intent);
  const primary = suggestion?.close && !/\d/.test(message) && !service.test(suggestion.query) ? suggestion.query : message;
  const reply = filterDecorativeMatches(message, await lookup(primary));
  if (!needsRecovery(reply) || protectedTurn || explicitCode) return respond(reply);

  // Bound the second pass. A semantic rewrite gets a verification question,
  // never a speculative quote. A no-match is different from a service error.
  const alternate = suggestion && !suggestion.close ? suggestion
    : canInterpret ? suggestedSearch(message, await infer(true)) : null;
  const literal = productQueryTerms(message).join(" ");
  const query = alternate?.query || literal;
  if (query && query !== normalizeProductQuery(primary) && !service.test(query)) {
    const retry = await lookup(query, true);
    if (retry.products?.length && alternate && !alternate.close) {
      const options = retry.products.slice(0, 3).map(({ code, name }) => ({ code, name }));
      return respond({
        text: "¿Te refieres a " + options.map(p => p.name + " (" + p.code + ")").join(" o a ") + "? Dime cuál para verificar el precio.",
        searchClarification: options, meta: { intent: "web-suggestion" },
      });
    }
    if (!needsRecovery(retry)) return respond(retry);
  }
  if (reply.meta?.intent === "product-unavailable") return respond(reply);
  if (codes.length && (reference || /\b(?:ese|esa|este|foto|anterior|mostraste)\b/.test(text))) return respond(clarifyOptions(memory));
  return respond({
    text: "Para buscarlo mejor, ¿qué tipo de producto necesitas y para qué lo usarías? También puedes decirme la marca o el código.",
    meta: { intent: "web-search-clarification" },
  });
}
