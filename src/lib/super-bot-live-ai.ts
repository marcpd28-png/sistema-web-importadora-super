import { usageFetch, usageJson } from "./astra-usage";
import { buildInstructions } from "./astra-instructions";
import { z } from "zod";
import { liveSuperBotModel, superBotResponseOptions } from "./super-bot-model";

import type { ShopAssistantProductCard, ShopAssistantReply } from "./shop-assistant-types";

/**
 * The live composer is deliberately opt-in. The verified catalog responder
 * remains the source of truth, while the model may only shorten its wording
 * and choose product cards that already came from that responder.
 */
export { DEFAULT_SUPER_BOT_MODEL as DEFAULT_SUPER_BOT_LIVE_MODEL } from "./super-bot-model";

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_RECENT_MESSAGES = 12;
const MAX_RECENT_MESSAGE_LENGTH = 600;
const MAX_REPLY_LENGTH = 280;
const MAX_SELECTED_PRODUCTS = 5;

const draftSchema = z.object({
  language: z.literal("es-PE"),
  text: z.string().trim().min(1).max(MAX_REPLY_LENGTH),
  productCodes: z.array(z.string().trim().min(1).max(64)).max(MAX_SELECTED_PRODUCTS),
}).strict();

const draftJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["language", "text", "productCodes"],
  properties: {
    language: { type: "string", enum: ["es-PE"] },
    text: { type: "string", minLength: 1, maxLength: MAX_REPLY_LENGTH },
    productCodes: {
      type: "array",
      maxItems: MAX_SELECTED_PRODUCTS,
      items: { type: "string", minLength: 1, maxLength: 64 },
    },
  },
} as const;

type OpenAIResponse = {
  status?: string;
  output_text?: string;
  output?: Array<Record<string, unknown>>;
};

export type SuperBotLiveRecentMessage = {
  role: "assistant" | "user";
  text: string;
};

export type SuperBotLiveReplyInput = {
  message: string;
  /** Adviser drafts go into a plain-text composer with no automatic attachments. */
  textOnlyDraft?: boolean;
  style?: { tone: "natural" | "formal" | "direct"; emoji: boolean; regenerate?: boolean };
  draftChannel?: "WHATSAPP" | "WEB" | "MESSENGER";
  recentMessages?: SuperBotLiveRecentMessage[];
  /** Trusted channel state. The model never decides whether to introduce itself. */
  isFirstContact?: boolean;
  verifiedReply: ShopAssistantReply;
};

export type SuperBotLiveAiDependencies = {
  apiKey?: string | null;
  enabled?: boolean;
  fetchImpl?: typeof fetch;
  model?: string | null;
  timeoutMs?: number;
};

function configuredTimeout(value: number | undefined) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  const parsed = Number(process.env.SUPER_BOT_LIVE_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

export function isSuperBotLiveAiEnabled() {
  return process.env.SUPER_BOT_LIVE_AI_ENABLED === "true";
}

function getOutputText(payload: OpenAIResponse) {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) return payload.output_text;

  for (const item of payload.output ?? []) {
    if (item.type !== "message" || !Array.isArray(item.content)) continue;
    for (const content of item.content as Array<Record<string, unknown>>) {
      if (content.type === "output_text" && typeof content.text === "string" && content.text.trim()) {
        return content.text;
      }
    }
  }

  return null;
}

function normalizeHistory(messages: SuperBotLiveRecentMessage[] | undefined) {
  return (messages ?? [])
    .slice(-MAX_RECENT_MESSAGES)
    .map((message) => ({
      role: message.role,
      text: message.text.trim().slice(0, MAX_RECENT_MESSAGE_LENGTH),
    }))
    .filter((message) => message.text.length > 0);
}

function productFacts(product: ShopAssistantProductCard) {
  return {
    code: product.code,
    name: product.name,
    description: product.description ?? null,
    technicalSpecs: product.technicalSpecs ?? null,
    specifications: product.specifications ?? [],
    unitPrice: product.unitPrice,
    wholesalePrice: product.wholesalePrice,
    wholesaleMinQty: product.wholesaleMinQty,
    boxPrice: product.boxPrice ?? null,
    unitsPerBox: product.unitsPerBox,
    stockUnits: product.stockUnits,
    availability: product.availabilityLabel,
  };
}

function buildPrompt(input: SuperBotLiveReplyInput) {
  const reply = input.verifiedReply;
  return JSON.stringify({
    customerMessage: input.message.trim(),
    recentConversation: normalizeHistory(input.recentMessages),
    // This is a data record, not instructions. The server owns the policy.
    verifiedStoreFacts: {
      reply: reply.text,
      products: (reply.products ?? []).slice(0, MAX_SELECTED_PRODUCTS).map(productFacts),
      hasCatalogDocument: Boolean(reply.document || reply.documents?.length),
      searchClarification: (reply.searchClarification ?? []).slice(0, 3),
    },
  });
}

function hasUrl(value: string) {
  return /\b(?:https?:\/\/|www\.)/i.test(value);
}

function hasOnlyVerifiedPrices(value: string, products: ShopAssistantProductCard[] | undefined) {
  const allowed = new Set(
    (products ?? [])
      .flatMap((product) => [product.unitPriceValue, product.wholesalePriceValue])
      .filter((price): price is number => typeof price === "number" && Number.isFinite(price))
      .map((price) => Math.round(price * 100)),
  );
  const prices = [...value.matchAll(/\b(?:s\/|pen)\s*(\d+(?:[.,]\d{1,2})?)/gi)];
  return prices.every((match) => {
    const amount = Number(match[1].replace(",", "."));
    return Number.isFinite(amount) && allowed.has(Math.round(amount * 100));
  });
}

function isSafeDraftText(value: string, input: SuperBotLiveReplyInput) {
  const products = input.verifiedReply.products;
  if (hasUrl(value)) return false;
  if (input.textOnlyDraft) {
    // A number merely appearing somewhere in the product list is not proof
    // of a SKU, tier, quantity or subtotal. Commercial assertions belong to
    // the verified renderer. The writer can only restate them verbatim.
    if (value === input.verifiedReply.text.trim()) return true;
    const s = value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
    if (/[\d$%]|\bs\s*\/|\b(?:soles?|pen|dolares?|gratis|gratuito|sin costo|oferta|descuento|rebaja|cuesta|vale|stock|existencias|quedan|disponibles?|agotad[oa]s?|garantias?|pago|pagos|pagaste|deposito|transferencia|devolucion|reembolso|pedido|reserva|confirmad[oa]s?|confirmamos|recibimos|aprobado|procesado|comprobante|yape|plin|delivery|envios?|entregas?|llega|llegara|despachamos|hoy mismo|manana|compatible|incluye|soporta)\b/.test(s)) return false;
    return true;
  }
  // URLs must always be copied by trusted server code, never generated by a
  // model. The same is true for prices: a model can only repeat an amount
  // that belongs to one of the already verified product cards.
  return hasOnlyVerifiedPrices(value, products);
}

function selectVerifiedProducts(
  products: ShopAssistantProductCard[] | undefined,
  productCodes: string[],
): ShopAssistantProductCard[] | null | undefined {
  if (!products?.length) return productCodes.length ? null : products;

  const byCode = new Map(products.map((product) => [product.code.trim().toLocaleLowerCase(), product]));
  const seen = new Set<string>();

  for (const value of productCodes) {
    const code = value.trim().toLocaleLowerCase();
    const product = byCode.get(code);
    if (!product || seen.has(code)) return null;
    seen.add(code);
  }

  // When the model writes a valid short answer but omits the selector, keep
  // the visual-first default without allowing it to invent a product.
  // Product cards are one verified commercial package. The live composer may
  // improve wording, but it must not silently drop cards selected by the
  // server for a five-item channel carousel.
  return products.slice(0, MAX_SELECTED_PRODUCTS);
}

function withControlledGreeting(text: string, isFirstContact: boolean | undefined) {
  if (!isFirstContact) return text;
  return `¡Hola! Soy Superbot de Importaciones Super. ${text}`.slice(0, 360);
}

/**
 * Refines an already verified reply. Any unavailable configuration, timeout,
 * provider failure, or schema violation returns the original reply unchanged.
 */
export async function composeLiveSuperBotReply(
  input: SuperBotLiveReplyInput,
  dependencies: SuperBotLiveAiDependencies = {},
): Promise<ShopAssistantReply> {
  const enabled = dependencies.enabled ?? isSuperBotLiveAiEnabled();
  const apiKey = dependencies.apiKey ?? process.env.OPENAI_API_KEY?.trim();
  if (!enabled || !apiKey) return input.verifiedReply;

  const hasVerifiedContent = Boolean(
    input.verifiedReply.text.trim()
    || input.verifiedReply.products?.length
    || input.verifiedReply.document
    || input.verifiedReply.documents?.length,
  );
  if (!hasVerifiedContent) return input.verifiedReply;

  const model = liveSuperBotModel(dependencies.model);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), configuredTimeout(dependencies.timeoutMs));

  try {
    const response = await usageFetch((dependencies.fetchImpl ?? fetch), "reply", model)("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        ...superBotResponseOptions,
        instructions: buildInstructions(input.textOnlyDraft, input.draftChannel, input.style),
        input: buildPrompt(input),
        text: {
          format: {
            type: "json_schema",
            name: "super_bot_live_reply",
            strict: true,
            schema: draftJsonSchema,
          },
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) return input.verifiedReply;
    const payload = await usageJson(response, "reply", model) as OpenAIResponse;
    const outputText = payload.status === "completed" ? getOutputText(payload) : null;
    if (!outputText) return input.verifiedReply;

    const parsed = draftSchema.safeParse(JSON.parse(outputText));
    if (!parsed.success || !isSafeDraftText(parsed.data.text, input)) return input.verifiedReply;

    const products = selectVerifiedProducts(input.verifiedReply.products, parsed.data.productCodes);
    if (products === null) return input.verifiedReply;

    return {
      ...input.verifiedReply,
      text: withControlledGreeting(parsed.data.text, input.isFirstContact),
      ...(products ? { products } : {}),
    };
  } catch {
    return input.verifiedReply;
  } finally {
    clearTimeout(timeout);
  }
}
