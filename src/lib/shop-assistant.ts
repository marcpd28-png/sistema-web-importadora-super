import { isPhotoViewUrl } from "./catalog-photo-views";
import {salesGuard} from "./astra-eligibility";
import { requestedBoomboxGeneration, isJblBoomboxVariant } from "./jbl-boombox";
import { buildProductTypeClarification, hasPendingProductTypeClarification, narrowProductsToKnownUse, productContextMatchesMessage, resolveProductSearchContext } from "./product-clarification";
import { inferShownProductReference, isProductPriceQuestion, resolveShownProductReference, type ReferenceInput, type ReferenceProduct, type ReferenceDecision } from "./product-reference";
import {
  inferCatalogSearchIntentFromDatabase,
  matchesProductQuery,
  productQueryTerms,
  searchCatalogIdentity,
  loadCatalogIdentities,
  type CatalogSearchInference,
} from "./catalog-query";
import { assessProductAvailability, isSaleableProduct, type ProductAvailability } from "./product-availability";
import { interpretProductQuery } from "./product-query-interpretation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getPreferredProductImageUrl } from "@/lib/product-media";
import { getTelegramProductImageUrl } from "@/lib/telegram-product-image";
import { buildRealProductPhotoWhere } from "@/lib/store-shared";
import { DEFAULT_STORE_HOURS } from "./store-hours";
import { formatCurrency, PUBLIC_MESSENGER_URL } from "@/lib/utils";
import type {
  ShopAssistantChannelAction,
  ShopAssistantProductCard,
  ShopAssistantQuickAction,
  ShopAssistantReply,
} from "@/lib/shop-assistant-types";
import { isGenericProductPhotoUrl } from "@/lib/store-shared";
import {
  buildGiftReply,
  detectGiftIntent,
  getGiftAvoidTerms,
  isFatherGiftProduct,
  getStrictGiftTerms,
  type GiftIntentResult,
} from "@/lib/shop-gift-intent";
import {
  deriveConversationProductState,
  reconcileConversationProductSelections,
} from "@/lib/conversation-product-state";

/** The highest card count supported by the configured conversational package. */
/** Three images are the concise, mobile-friendly product preview. Customers
 * receive a direct filtered-store link for every matching item. */
const MAX_PRODUCTS = 3;
const MAX_SEARCH_CANDIDATES = 80;
const STOPWORDS = new Set([
  "a",
  "al",
  "algo",
  "alguna",
  "alguno",
  "algun",
  "barato",
  "baratos",
  "busca",
  "busco",
  "buscando",
  "como",
  "con",
  "cual",
  "cuanto",
  "cuesta",
  "de",
  "del",
  "disponible",
  "disponibles",
  "el",
  "en",
  "es",
  "esta",
  "este",
  "hay",
  "la",
  "las",
  "los",
  "me",
  "mejor",
  "mi",
  "modelo",
  "modelos",
  "muestrame",
  "muéstrame",
  "necesito",
  "para",
  "por",
  "presupuesto",
  "precio",
  "producto",
  "productos",
  "opcion",
  "opciones",
  "q",
  "que",
  "qué",
  "quiero",
  "recomienda",
  "recomendame",
  "recomiéndame",
  "recomendar",
  "recomiendas",
  "si",
  "unidad",
  "unidades",
  "sol",
  "soles",
  "tendra",
  "tendran",
  "tendrás",
  "tiene",
  "tienen",
  "tienes",
  "estoy",
  "tu",
  "todos",
  "todas",
  "un",
  "una",
  "unas",
  "unos",
  "ver",
  "electrico",
  "electrica",
  "electricos",
  "electricas",
]);

const CATEGORY_FOCUS_ALIASES: Record<string, string[]> = {
  televisor: ["televisor", "televisores", "tv"],
  celular: ["celular", "celulares", "telefono", "smartphone", "iphone"],
  tablet: ["tablet", "tablets"],
  parlante: ["parlante", "parlantes", "altavoz", "speaker"],
  teclado: ["teclado", "teclados", "keyboard"],
  mouse: ["mouse", "mause", "raton"],
  audifonos: ["audifono", "audifonos", "auricular", "auriculares", "headset"],
  auriculares: ["audifono", "audifonos", "auricular", "auriculares", "headset"],
  masajeador: ["masajeador", "masajeadores", "masaje", "masajes", "massage", "massager"],
  scooter: ["scooter", "scoter", "scuter", "patineta"],
  repetidor_wifi: ["repetidor", "repetidores", "extensor", "extensores", "range extender"],
};

const PRODUCT_FOCUS_LABELS: Record<string, string> = {
  televisor: "televisores",
  celular: "celulares",
  tablet: "tablets",
  parlante: "parlantes",
  teclado: "teclados",
  mouse: "mouses",
  audifonos: "audífonos",
  auriculares: "auriculares",
  masajeador: "masajeadores",
  scooter: "scooters",
  repetidor_wifi: "repetidores Wi‑Fi",
};

// These are preferences, not product specifications the catalog can verify.
// Measurements, model numbers, brands, colors and capacities stay strict.
const VAGUE_FOCUS_MODIFIERS = new Set([
  "grande",
  "grandes",
  "gigante",
  "gigantes",
  "enorme",
  "enormes",
]);

const CATEGORY_FOCUS_EXCLUSIONS: Record<string, string[]> = {
  teclado: ["audifono", "audifonos", "auricular", "auriculares", "headset"],
  mouse: ["audifono", "audifonos", "auricular", "auriculares", "headset"],
  audifonos: ["teclado", "key board", "keyboard", "mouse", "mause"],
  auriculares: ["teclado", "key board", "keyboard", "mouse", "mause"],
  scooter: ["hervidor", "cocina", "audifono", "auricular"],
};

const GIFT_SEARCH_SEEDS = [
  "audifonos",
  "auriculares",
  "parlante",
  "smart watch",
  "accesorios para celular",
  "hogar",
  "cocina",
  "cuidado personal",
  "tecnologia",
  "organizador",
  "iluminacion",
];

const WHATSAPP_RESTOCK_GROUP_URL = "https://chat.whatsapp.com/DzC3uepgwGE5vrdMtDpPpF";

export type AssistantProductRecord = {
  id: string;
  slug: string;
  code: string;
  externalCode?: string | null;
  externalId?: string | null;
  name: string;
  description: string | null;
  technicalSpecs?: string | null;
  specifications?: Array<{ name: string; value: string }>;
  brand: string | null;
  category: string | null;
  categoryId?: string | null;
  imageUrl?: string | null;
  sourceImageUrl?: string | null;
  localImageUrl?: string | null;
  media?: Array<{
    type: "IMAGE" | "VIDEO";
    url: string;
    altText: string | null;
    sortOrder: number;
  }>;
  unitPrice: Prisma.Decimal | number;
  wholesalePrice: Prisma.Decimal | number | null;
  wholesaleMinQty: number;
  boxPrice: Prisma.Decimal | number | null;
  unitsPerBox: number | null;
  stockUnits: number;
  isVisible?: boolean;
  recommendedQuantity?: number;
  recommendationReason?: string;
};

export type AssistantCategoryRecord = {
  id: string;
  name: string;
  slug: string;
};

export type AssistantSettingsRecord = {
  businessName: string;
  currencySymbol: string;
  supportHours: string;
  messengerUrl: string;
  botProductCardLimit?: number;
  botMoreOptionsEnabled?: boolean;
  botCatalogActionEnabled?: boolean;
};

export type ShopAssistantRepository = {
  getBaseData: () => Promise<{
    settings: AssistantSettingsRecord;
    categories: AssistantCategoryRecord[];
  }>;
  findProductByCode: (code: string) => Promise<AssistantProductRecord | null>;
  searchVisibleProducts: (query: string) => Promise<AssistantProductRecord[]>;
  findBoomboxVariants?: () => Promise<AssistantProductRecord[]>;
  inferProductReference?: (input: ReferenceInput, candidates: ReferenceProduct[]) => Promise<ReferenceDecision | null>;
  /** Exact catalog matches that currently cannot be sold because they are
   * hidden, out of stock, or lack a valid price. Never use these as cards. */
  searchUnavailableProducts?: (query: string) => Promise<AssistantProductRecord[]>;
  inferProductSearch?: (query: string) => Promise<CatalogSearchInference>;
  inspectProductAvailability?: (query: string, message: string) => Promise<(Omit<ProductAvailability, "alternativeIds"> & { alternatives: AssistantProductRecord[] }) | null>;
  getFeaturedProducts: () => Promise<AssistantProductRecord[]>;
  getCategoryProducts: (categoryId: string) => Promise<AssistantProductRecord[]>;
  getRelatedProducts: (product: AssistantProductRecord) => Promise<AssistantProductRecord[]>;
};

export function normalizeAssistantText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getAvailabilityLabel(stockUnits: number) {
  if (stockUnits <= 0) {
    return "Sin stock";
  }

  if (stockUnits <= 12) {
    return "Stock bajo";
  }

  return "Disponible";
}

function getAssistantProductImage(product: AssistantProductRecord) {
  const realImageMedia = product.media
    ?.slice()
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .find((item) => item.type === "IMAGE" && !isGenericProductPhotoUrl(item.url));

  const preferredUrl = getPreferredProductImageUrl({
    localImageUrl: product.localImageUrl ?? null,
    imageUrl: product.sourceImageUrl ?? product.imageUrl ?? null,
    media: product.media?.filter((item) => item.type === "IMAGE") ?? [],
  });

  if (preferredUrl) {
    return {
      imageUrl: preferredUrl,
      // Messenger and TikTok use this local JPEG. The route resolves this
      // exact product again and reads only its local catalogue mirror.
      telegramImageUrl: getTelegramProductImageUrl(product.code, {
        localImageUrl: product.localImageUrl,
        media: product.media,
      }),
      // Channel adapters can choose the original public photograph when their
      // provider cannot consume an optimized local WebP copy.
      outboundImageUrl: isPhotoViewUrl(preferredUrl) ? null : [product.sourceImageUrl, realImageMedia?.url, product.imageUrl]
        .map((url) => url?.trim() ?? "")
        .find((url) => url && !isGenericProductPhotoUrl(url) && /^https?:\/\//i.test(url)) ?? null,
      imageAlt: realImageMedia?.altText ?? product.name,
    };
  }

  return {
    imageUrl: null,
    telegramImageUrl: null,
    outboundImageUrl: null,
    imageAlt: null,
  };
}

export function mapAssistantProduct(
  product: AssistantProductRecord,
  currencySymbol: string,
): ShopAssistantProductCard {
  const unitPrice = Number(product.unitPrice);
  const wholesalePrice = product.wholesalePrice !== null ? Number(product.wholesalePrice) : null;
  const image = getAssistantProductImage(product);

  return {
    id: product.id,
    slug: product.slug,
    code: product.code,
    name: product.name,
    description: product.description,
    technicalSpecs: product.technicalSpecs?.trim() || product.specifications?.map((item) => `${item.name}: ${item.value}`).join("\n") || null,
    specifications: product.specifications ?? [],
    brand: product.brand,
    category: product.category,
    imageUrl: image.imageUrl,
    telegramImageUrl: image.telegramImageUrl,
    outboundImageUrl: image.outboundImageUrl,
    imageAlt: image.imageAlt,
    unitPrice: formatCurrency(unitPrice, currencySymbol),
    unitPriceValue: unitPrice,
    wholesalePrice: wholesalePrice ? formatCurrency(wholesalePrice, currencySymbol) : null,
    wholesalePriceValue: wholesalePrice,
    wholesaleMinQty: product.wholesaleMinQty,
    boxPrice: product.boxPrice !== null ? formatCurrency(Number(product.boxPrice), currencySymbol) : null,
    boxPriceValue: product.boxPrice !== null ? Number(product.boxPrice) : null,
    recommendedQuantity: product.recommendedQuantity,
    recommendationReason: product.recommendationReason,
    unitsPerBox: product.unitsPerBox,
    availabilityLabel: getAvailabilityLabel(product.stockUnits),
    stockUnits: product.stockUnits,
  };
}

export const ASSISTANT_PRODUCT_SELECT = {
  id: true,
  slug: true,
  code: true,
  externalCode: true,
  externalId: true,
  name: true,
  description: true,
  technicalSpecs: true,
  specifications: { orderBy: { sortOrder: "asc" }, select: { name: true, value: true } },
  brand: true,
  category: true,
  categoryId: true,
  imageUrl: true,
  sourceImageUrl: true,
  localImageUrl: true,
  media: {
    orderBy: { sortOrder: "asc" },
    take: 4,
    select: {
      type: true,
      url: true,
      altText: true,
      sortOrder: true,
    },
  },
  unitPrice: true,
  wholesalePrice: true,
  wholesaleMinQty: true,
  boxPrice: true,
  unitsPerBox: true,
  stockUnits: true,
  isVisible: true,
} satisfies Prisma.ProductSelect;

function extractProductCode(message: string) {
  const normalized = message
    .toUpperCase()
    .replace(/\bCODIGO\b/g, " ")
    .replace(/\bCÓDIGO\b/g, " ")
    .trim();

  const compoundMatch = normalized.match(/\b([A-Z]{2,})\s*-?\s*(\d{2,})\b/);
  if (compoundMatch && !STOPWORDS.has(compoundMatch[1].toLowerCase())) {
    return `${compoundMatch[1]}-${compoundMatch[2]}`;
  }

  const numericMatch = normalized.match(/\b(\d{2,})\s*-\s*(\d{2,})\b/);
  if (numericMatch) {
    return `${numericMatch[1]}-${numericMatch[2]}`;
  }

  const compactMatches = normalized.match(/\b[A-Z0-9-]{4,}\b/g) ?? [];

  for (const match of compactMatches) {
    const candidate = match.replace(/\s+/g, "");

    if (/\d/.test(candidate)) {
      return candidate;
    }
  }

  return null;
}

function buildCodeCandidates(code: string) {
  const normalized = code.trim().toUpperCase();
  const compact = normalized.replace(/[^A-Z0-9]/g, "");
  const withHyphen = compact.replace(/^([A-Z]{1,6})(\d{2,})$/, "$1-$2");

  return Array.from(new Set([normalized, compact, withHyphen].filter(Boolean)));
}

function extractSearchTerms(message: string) {
  return productQueryTerms(removeBudgetText(message).replace(/\b\d+\s*(?:unidades?|uds?|piezas?)\b/gi, " ")).join(" ");
}

type ProductFocus = {
  canonical: string;
  aliases: string[];
};

function canBroadenVagueProductFocus(query: string, focus: ProductFocus) {
  const focusTerms = new Set(focus.aliases.flatMap((alias) => productQueryTerms(alias)));
  const modifiers = productQueryTerms(query).filter((term) => !focusTerms.has(term));

  return modifiers.length > 0 && modifiers.every((term) => VAGUE_FOCUS_MODIFIERS.has(term));
}

function getProductFocusLabel(focus: ProductFocus) {
  return PRODUCT_FOCUS_LABELS[focus.canonical] ?? focus.aliases[0];
}

function requestedBrandLabel(query: string, products: AssistantProductRecord[]) {
  const queryTerms = new Set(productQueryTerms(query));
  for (const brand of products.map((product) => product.brand?.trim()).filter((brand): brand is string => Boolean(brand))) {
    if (productQueryTerms(brand).some((term) => queryTerms.has(term))) return brand;
  }
  return null;
}

function detectProductFocus(query: string): ProductFocus | null {
  const normalized = normalizeAssistantText(query);
  let selectedFocus: ProductFocus | null = null;
  let selectedIndex = Number.POSITIVE_INFINITY;

  for (const [canonical, aliases] of Object.entries(CATEGORY_FOCUS_ALIASES)) {
    for (const alias of aliases) {
      const aliasIndex = normalized.indexOf(alias);
      if (aliasIndex >= 0 && aliasIndex < selectedIndex) {
        selectedFocus = { canonical, aliases };
        selectedIndex = aliasIndex;
      }
    }
  }

  return selectedFocus;
}

function normalizeProductSearchText(product: AssistantProductRecord) {
  return normalizeAssistantText(
    [
      product.code,
      product.externalCode,
      product.externalId,
      product.name,
      product.description ?? "",
      product.technicalSpecs ?? "",
      product.brand ?? "",
      product.category ?? "",
    ]
      .filter(Boolean)
      .join(" "),
  );
}

export const matchesAllRequiredSearchTerms = matchesProductQuery;

function productMatchesFocus(product: AssistantProductRecord, focus: ProductFocus) {
  const text = normalizeProductSearchText(product);
  const hasPositiveHit = focus.aliases.some((alias) => text.includes(alias));
  const exclusionTerms = CATEGORY_FOCUS_EXCLUSIONS[focus.canonical] ?? [];
  const hasExclusion = exclusionTerms.some((term) => text.includes(term));

  return hasPositiveHit && !hasExclusion;
}

function removeBudgetText(message: string) {
  return message
    .replace(/\b(?:s\/|s\.\/|pen)\s*\d+(?:[.,]\d{1,2})?\b/gi, " ")
    .replace(/\b\d+(?:[.,]\d{1,2})?\s*(?:soles?|s\/|s\.\/|pen)\b/gi, " ")
    .replace(
      /\b(?:presupuesto|hasta|maximo|máximo|maxima|máxima|aprox|aproximado|alrededor|cerca de)\s*(?:de|es|unos|unas)?\s*(?:s\/|s\.\/|pen)?\s*\d+(?:[.,]\d{1,2})?\b/gi,
      " ",
    );
}

function extractBudget(message: string) {
  const candidates = [
    ...message.matchAll(/\b(?:s\/|s\.\/|pen)\s*(\d+(?:[.,]\d{1,2})?)\b/gi),
    ...message.matchAll(/\b(\d+(?:[.,]\d{1,2})?)\s*(?:soles?|s\/|s\.\/|pen)\b/gi),
    ...message.matchAll(
      /\b(?:presupuesto|hasta|maximo|máximo|maxima|máxima|aprox|aproximado|alrededor|cerca de)\s*(?:de|es|unos|unas)?\s*(?:s\/|s\.\/|pen)?\s*(\d+(?:[.,]\d{1,2})?)\b/gi,
    ),
  ];
  const values = candidates
    .map((match) => Number(match[1].replace(",", ".")))
    .filter((value) => Number.isFinite(value) && value > 0);

  return values[0] ?? null;
}

function extractQuantity(message: string) {
  const normalized = normalizeAssistantText(message);
  const matches = [
    ...normalized.matchAll(/^\s*(\d{1,4})\s*$/g),
    ...normalized.matchAll(/\b(\d{1,4})\s*(?:unidades|unidad|unds|und|piezas|pieza)\b/g),
    ...normalized.matchAll(/\bquiero\s*(\d{1,4})\b/g),
    ...normalized.matchAll(/\bpara\s*(\d{1,4})\b/g),
  ];
  const values = matches
    .map((match) => Number(match[1]))
    .filter((value) => Number.isInteger(value) && value > 0);

  return values[0] ?? null;
}

function scoreAssistantProduct(
  product: AssistantProductRecord,
  query: string,
  focus: ProductFocus | null = null,
) {
  const normalizedQuery = normalizeAssistantText(query);
  const normalizedCode = normalizeAssistantText(product.code);
  const normalizedName = normalizeAssistantText(product.name);
  const normalizedBrand = normalizeAssistantText(product.brand ?? "");
  const normalizedCategory = normalizeAssistantText(product.category ?? "");
  const normalizedDescription = normalizeAssistantText(product.description ?? "");
  const normalizedSpecs = normalizeAssistantText(product.technicalSpecs ?? "");
  let score = 0;

  if (normalizedCode === normalizedQuery) score += 120;
  if (normalizedCode.startsWith(normalizedQuery)) score += 90;
  if (normalizedName.startsWith(normalizedQuery)) score += 72;
  if (normalizedName.includes(normalizedQuery)) score += 48;
  if (normalizedBrand.includes(normalizedQuery)) score += 24;
  if (normalizedCategory.includes(normalizedQuery)) score += 20;
  if (normalizedDescription.includes(normalizedQuery)) score += 14;
  if (normalizedSpecs.includes(normalizedQuery)) score += 10;
  if (product.stockUnits > 0) score += 8;
  if (product.wholesalePrice !== null) score += 5;

  if (focus) {
    const focusMatch = focus.aliases.some((alias) => {
      return (
        normalizedCategory === alias ||
        normalizedName === alias ||
        normalizedName.includes(alias) ||
        normalizedCategory.includes(alias)
      );
    });
    const focusNameHit = focus.aliases.some((alias) => normalizedName.includes(alias));
    const focusSpecsHit = focus.aliases.some((alias) => normalizedSpecs.includes(alias));

    if (focusMatch) {
      score += 100;
    }

    if (focusNameHit) {
      score += 50;
    }

    if (focusSpecsHit) {
      score += 10;
    }

    if (!focusMatch && !focusNameHit && !focusSpecsHit) {
      score -= 100;
    }

    const exclusionTerms = CATEGORY_FOCUS_EXCLUSIONS[focus.canonical] ?? [];
    if (
      exclusionTerms.some((term) => {
        return (
          normalizedName.includes(term) ||
          normalizedCategory.includes(term) ||
          normalizedSpecs.includes(term)
        );
      })
    ) {
      score -= 120;
    }
  }

  return score;
}

function scoreGiftProduct(
  product: AssistantProductRecord,
  query: string,
  giftIntent: GiftIntentResult,
) {
  const normalizedText = normalizeProductSearchText(product);
  let score = scoreAssistantProduct(product, query);
  const positiveTerms = giftIntent.keywords;
  const avoidTerms = [
    "bolsa de agua",
    "bolsa",
    "agua",
    "cocina",
    "hogar",
    "herramienta",
    "repuesto",
    "limpieza",
    "cable",
    "adaptador",
    "organizador",
  ];

  for (const strictTerm of getStrictGiftTerms(giftIntent.profile)) {
    if (normalizedText.includes(strictTerm)) {
      score += 18;
    }
  }

  for (const strictAvoidTerm of getGiftAvoidTerms(giftIntent.profile)) {
    if (normalizedText.includes(strictAvoidTerm)) {
      score -= 30;
    }
  }

  for (const term of positiveTerms) {
    if (normalizedText.includes(term)) {
      score += 14;
    }
  }

  for (const term of avoidTerms) {
    if (normalizedText.includes(term)) {
      score -= 18;
    }
  }

  if (giftIntent.profile === "woman" || giftIntent.profile === "mother" || giftIntent.profile === "partner") {
    if (
      normalizedText.includes("audifono") ||
      normalizedText.includes("auricular") ||
      normalizedText.includes("smart watch") ||
      normalizedText.includes("parlante") ||
      normalizedText.includes("accesorio") ||
      normalizedText.includes("reloj") ||
      normalizedText.includes("lampara")
    ) {
      score += 10;
    }
  }

  if (giftIntent.profile === "man" || giftIntent.profile === "father" || giftIntent.profile === "gamer") {
    if (
      normalizedText.includes("audifono") ||
      normalizedText.includes("auricular") ||
      normalizedText.includes("mouse") ||
      normalizedText.includes("teclado") ||
      normalizedText.includes("parlante") ||
      normalizedText.includes("reloj")
    ) {
      score += 10;
    }
  }

  return score;
}

function getProductUnitPrice(product: AssistantProductRecord) {
  return Number(product.unitPrice);
}

function sortProductsForBudget(
  products: AssistantProductRecord[],
  query: string,
  budget: number,
  focus: ProductFocus | null = null,
) {
  return products.slice().sort((left, right) => {
    const leftPrice = getProductUnitPrice(left);
    const rightPrice = getProductUnitPrice(right);
    const leftDistance = Math.abs(leftPrice - budget);
    const rightDistance = Math.abs(rightPrice - budget);

    if (leftDistance !== rightDistance) {
      return leftDistance - rightDistance;
    }

    const leftOverBudget = leftPrice > budget ? 1 : 0;
    const rightOverBudget = rightPrice > budget ? 1 : 0;

    if (leftOverBudget !== rightOverBudget) {
      return leftOverBudget - rightOverBudget;
    }

    return scoreAssistantProduct(right, query, focus) - scoreAssistantProduct(left, query, focus);
  });
}

export function isAdultAssistantProduct(product: Pick<AssistantProductRecord, "name" | "category" | "brand">) {
  const text = normalizeAssistantText(
    `${product.name} ${product.category ?? ""} ${product.brand ?? ""}`,
  );

  return (
    /\b(?:bienestar intimo|juguetes? sexual(?:es)?|vibrador(?:es)?|dildos?|sex ?toys?)\b/.test(text) ||
    text.includes("consolador") ||
    text.includes("pretty love") ||
    text.includes("vibrator") ||
    text.includes("we love")
  );
}

export function isAdultIntent(value: string) {
  const text = normalizeAssistantText(value);

  return (
    text.includes("juguetes sexuales") ||
    text.includes("consolador") ||
    text.includes("vibrador") ||
    text.includes("sex toy") ||
    text.includes("sextoys")
  );
}

function filterSensitiveProducts(
  products: AssistantProductRecord[],
  allowSensitive: boolean,
) {
  return allowSensitive ? products : products.filter((product) => !isAdultAssistantProduct(product));
}

function withRecommendation(
  product: AssistantProductRecord,
  recommendationReason: string,
  recommendedQuantity?: number | null,
): AssistantProductRecord {
  return {
    ...product,
    recommendedQuantity: recommendedQuantity ?? undefined,
    recommendationReason,
  };
}

export function getEffectivePrice(product: AssistantProductRecord, quantity: number | null) {
  const unitPrice = getProductUnitPrice(product);
  const wholesalePrice =
    product.wholesalePrice !== null ? Number(product.wholesalePrice) : null;

  if (quantity && wholesalePrice && quantity >= product.wholesaleMinQty) {
    return wholesalePrice;
  }

  return unitPrice;
}

function unavailableProductReply(
  product: AssistantProductRecord,
  messengerUrl: string,
): ShopAssistantReply {
  return {
    text: `${product.name} (${product.code}) se acaba de agotar o no está disponible por el momento. Un asesor puede anotarte para avisarte cuando vuelva a llegar. También puedes unirte a nuestro grupo de WhatsApp para enterarte de las reposiciones: ${WHATSAPP_RESTOCK_GROUP_URL}`,
    quickActions: buildQuickActions([
      { label: "Unirme al grupo WhatsApp", href: WHATSAPP_RESTOCK_GROUP_URL, accent: true },
      { label: "Hablar con un asesor", href: messengerUrl },
    ]),
    meta: { intent: "product-unavailable", usedOllama: false },
  };
}

function multiProductQuoteReply(
  lines: Array<{ product: AssistantProductRecord; quantity: number }>,
  currencySymbol: string,
  messengerUrl: string,
): ShopAssistantReply {
  const calculated = lines.map(({ product, quantity }) => {
    const unitPrice = getEffectivePrice(product, quantity);
    return { product, quantity, unitPrice, total: unitPrice * quantity };
  });
  const total = calculated.reduce((sum, line) => sum + line.total, 0);
  const detail = calculated.map(({ product, quantity, unitPrice, total: lineTotal }, index) => {
    const tier = product.wholesalePrice !== null && quantity >= product.wholesaleMinQty
      ? "mayorista"
      : "unitario";
    return `${index + 1}. ${product.name} (${product.code}) — ${quantity} unidad${quantity === 1 ? "" : "es"} a ${formatCurrency(unitPrice, currencySymbol)} c/u (${tier}). Subtotal: ${formatCurrency(lineTotal, currencySymbol)}.`;
  });

  return {
    text: `🛒 Resumen referencial de tu pedido:\n${detail.join("\n")}\n\nTotal estimado: ${formatCurrency(total, currencySymbol)}. El stock, la entrega y el pago se confirman antes de cerrar el pedido.`,
    quickActions: buildQuickActions([
      { label: "Cotizar con un asesor", href: messengerUrl, accent: true },
      { label: "Abrir carrito", href: "/?drawer=cart" },
    ]),
    meta: { intent: "multi-product-quote", usedOllama: false },
  };
}

function getSalesReason(
  product: AssistantProductRecord,
  input: {
    budget: number | null;
    quantity: number | null;
  },
  currencySymbol: string,
) {
  const stockLabel =
    product.stockUnits >= 30
      ? "buen stock"
      : product.stockUnits <= 12
        ? "stock bajo, conviene confirmar"
        : "stock disponible";
  const effectivePrice = getEffectivePrice(product, input.quantity);
  const priceLabel = formatCurrency(effectivePrice, currencySymbol);

  if (
    input.quantity &&
    product.wholesalePrice !== null &&
    input.quantity >= product.wholesaleMinQty
  ) {
    return `Conviene para ${input.quantity} unidades: activa mayorista a ${priceLabel} y tiene ${stockLabel}.`;
  }

  if (input.budget) {
    return `Es la opción más cercana a ${formatCurrency(input.budget, currencySymbol)} y tiene ${stockLabel}.`;
  }

  if (product.wholesalePrice !== null) {
    return `Buena opción por precio mayorista desde ${product.wholesaleMinQty} unidades y ${stockLabel}.`;
  }

  return `Buena opción por ${stockLabel}.`;
}

function applySalesRecommendations(
  products: AssistantProductRecord[],
  input: {
    budget: number | null;
    quantity: number | null;
  },
  currencySymbol: string,
) {
  return products.map((product, index) =>
    withRecommendation(
      product,
      index === 0
        ? getSalesReason(product, input, currencySymbol)
        : product.wholesalePrice !== null
          ? `También conviene por mayorista desde ${product.wholesaleMinQty}.`
          : "También puedes considerarlo como alternativa.",
      input.quantity,
    ),
  );
}

function sortProductsForQuantity(
  products: AssistantProductRecord[],
  quantity: number,
  query: string,
  focus: ProductFocus | null = null,
) {
  return products.slice().sort((left, right) => {
    const leftWholesaleApplies =
      left.wholesalePrice !== null && quantity >= left.wholesaleMinQty ? 1 : 0;
    const rightWholesaleApplies =
      right.wholesalePrice !== null && quantity >= right.wholesaleMinQty ? 1 : 0;

    if (leftWholesaleApplies !== rightWholesaleApplies) {
      return rightWholesaleApplies - leftWholesaleApplies;
    }

    const priceDifference = getEffectivePrice(left, quantity) - getEffectivePrice(right, quantity);
    if (priceDifference !== 0) {
      return priceDifference;
    }

    return scoreAssistantProduct(right, query, focus) - scoreAssistantProduct(left, query, focus);
  });
}

function buildQuickActions(actions: ShopAssistantQuickAction[]) {
  return actions.slice(0, 6);
}

function productCardLimit(settings: AssistantSettingsRecord) {
  const requested = Number(settings.botProductCardLimit);
  if (!Number.isFinite(requested)) return MAX_PRODUCTS;
  return Math.max(1, Math.min(MAX_PRODUCTS, Math.floor(requested)));
}

function buildRecommendationChannelActions(
  settings: AssistantSettingsRecord,
  query: string,
  hasMoreOptions: boolean,
): ShopAssistantChannelAction[] | undefined {
  const normalizedQuery = extractSearchTerms(query);
  const actions: ShopAssistantChannelAction[] = [];

  if (settings.botMoreOptionsEnabled !== false && hasMoreOptions) {
    actions.push({
      kind: "show-more",
      label: "Ver más opciones",
      message: "Muéstrame más opciones",
    });
  }

  if (settings.botCatalogActionEnabled !== false && normalizedQuery) {
    actions.push({
      kind: "request-catalog",
      label: "Solicitar catálogo",
      message: `Quiero catálogo de ${normalizedQuery}`,
    });
  }

  return actions.length ? actions : undefined;
}

function buildDefaultPrompts() {
  return [
    "Algo para regalar por cumpleaños",
    "Muéstrame ofertas",
    "Busco algo por menos de S/ 50",
    "¿Qué categorías tienes?",
  ];
}

function buildCatalogInferenceClarification(
  inference: Extract<CatalogSearchInference, { kind: "clarification" }>,
): ShopAssistantReply {
  // Do not echo arbitrary customer wording into a durable automatic reply.
  // The catalog interpretation itself remains specific and actionable.
  const requested = "la consulta indicada";
  const options = inference.interpretations.join(" o ");
  const onlyCandidate = inference.candidates.length === 1 ? inference.candidates[0] : null;
  const text = inference.crossFamily
    ? onlyCandidate
      ? `Creo que ${requested} se refiere a ${onlyCandidate.name} (${onlyCandidate.code}), que corresponde a ${options}. ¿Es correcto? Responde “sí” para ver precio y stock.`
      : `Para ${requested}, las coincidencias disponibles apuntan a ${options}. ¿Cuál buscas?`
    : `Para ${requested}, la medida indicada puede referirse a ${options}. ¿Cuál buscas?`;

  return {
    text,
    searchClarification: inference.candidates,
    contextProductCode: inference.crossFamily && onlyCandidate ? onlyCandidate.code : null,
    meta: { intent: "product_clarification", usedOllama: false },
  };
}

function catalogInferenceLead(inference: CatalogSearchInference | null) {
  return inference?.kind === "resolved"
    ? `Entendí que te refieres a ${inference.interpretation}. `
    : "";
}

function rejectsProductContext(message: string) {
  return /^(?:no\b|nope\b|negativo\b|ningun[oa]?\b|no es\b|otro\b|otra\b)/.test(
    normalizeAssistantText(message),
  );
}

// A card is a useful reference only while the customer is clearly talking
// about that same item. Keeping it for every later turn turns a prior product
// into an answer to unrelated questions such as delivery, district or contact.
const PRODUCT_CONTEXT_FOLLOW_UP_TERMS = new Set([
  "mayor",
  "mayorista",
  "precio",
  "precios",
  "stock",
  "disponible",
  "disponibilidad",
  "garantia",
  "garantias",
  "similar",
  "parecido",
  "parecida",
  "alternativa",
  "alternativas",
  "barato",
  "barata",
  "economico",
  "economica",
]);

function isProductContextFollowUp(message: string) {
  const normalized = normalizeAssistantText(message);
  if (!normalized || rejectsProductContext(message) || extractProductCode(message)) return false;

  // Operational questions are never product-detail follow-ups. They can be
  // answered by the delivery, order or contact paths without showing a card
  // again.
  const isOperationalQuestion = /\b(?:envio|envios|delivery|entrega|despacho|provincia|agencia|distrito|whatsapp|wsp|contacto|asesor|pedido|pago)\b/.test(normalized);
  if (isOperationalQuestion) {
    return false;
  }

  if (extractQuantity(message) !== null) return true;
  if (/^(?:si|claro|dale|ok|okay|de acuerdo)$/.test(normalized)) return true;

  const isExplicitFollowUp = /\b(?:por mayor|mayorista|precio|cuanto cuesta|stock|disponib\w*|garantia\w*|similar\w*|parecid\w*|alternativ\w*|barat\w*|econom\w*)/.test(normalized);
  if (!isExplicitFollowUp) return false;

  // "¿Tienes algo parecido?" keeps the card context, while "¿Tienes algo
  // parecido a unos audífonos?" starts a new search.
  return productQueryTerms(removeBudgetText(message))
    .every((term) => PRODUCT_CONTEXT_FOLLOW_UP_TERMS.has(term));
}

function lastAssistantMessage(messages: Array<{ role: "assistant" | "user"; text: string }> | undefined) {
  for (const message of [...(messages ?? [])].reverse()) {
    if (message.role === "assistant" && message.text.trim()) return normalizeAssistantText(message.text);
  }
  return "";
}

function isAwaitingDeliveryLocation(messages: Array<{ role: "assistant" | "user"; text: string }> | undefined) {
  const lastReply = lastAssistantMessage(messages);
  return /\b(?:indica|indicame|dime)\b.*\b(?:distrito|ciudad)\b/.test(lastReply);
}

function isLimaLocationReply(message: string) {
  return /\b(?:lima|soy de lima|vivo en lima)\b/.test(normalizeAssistantText(message));
}

function shouldUseConversationContext(message: string, recentConversation: string) {
  if (!recentConversation.trim()) {
    return false;
  }

  const text = normalizeAssistantText(message);
  const followUpSignals =
    /\b(mas|otro|otra|otros|otras|similar|parecid|ese|esa|esos|esas|mismo|igual|tambien|alternativ|por mayor|mayorista|el de|la de|los de|las de|de ese|de esa|de los|de las)\b/.test(
      text,
    ) || text.length <= 18;

  if (!followUpSignals) {
    return false;
  }

  const hasDirectNewIntent =
    Boolean(extractProductCode(message)) ||
    Boolean(extractSearchTerms(message)) ||
    Boolean(detectProductFocus(message)) ||
    extractBudget(message) !== null ||
    extractQuantity(message) !== null ||
    isAdultIntent(message) ||
    detectGiftIntent(message).isGiftIntent ||
    /(oferta|ofertas|categoria|categorias|rubro|stock|messenger|pedido|cotizacion|cotizar)/.test(text);

  return !hasDirectNewIntent;
}

/**
 * A follow-up such as "¿tienes otras opciones?" has no product identity of
 * its own. Take the last meaningful customer search, never the assistant's
 * captions or wording: those often contain several model names and would
 * turn the next catalogue lookup into an impossible AND query.
 */
function latestCustomerProductQuery(messages: Array<{ role: "assistant" | "user"; text: string }> | undefined) {
  for (const message of [...(messages ?? [])].reverse()) {
    if (message.role !== "user") continue;
    const query = extractSearchTerms(message.text);
    if (query) return query;
  }
  return "";
}

function productCodeKey(value: string) {
  return normalizeAssistantText(value).replace(/[^a-z0-9]/g, "");
}

function assistantHistoryMentionsProductCode(
  messages: Array<{ role: "assistant" | "user"; text: string }> | undefined,
  code: string,
) {
  const normalizedCode = normalizeAssistantText(code);
  if (!normalizedCode) return false;
  const escaped = normalizedCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
  return (messages ?? []).some((message) =>
    message.role === "assistant" && pattern.test(normalizeAssistantText(message.text)),
  );
}

function wasProductAlreadyShown(
  product: AssistantProductRecord,
  shownProductCodes: string[] | undefined,
  recentMessages: Array<{ role: "assistant" | "user"; text: string }> | undefined,
) {
  const code = productCodeKey(product.code);
  if (!code) return false;
  if ((shownProductCodes ?? []).some((shown) => productCodeKey(shown) === code)) return true;
  // Compatibility during the bridge rollout: older visual replies kept the
  // product code in the photo caption, so use that trusted outbound history
  // until the bridge starts supplying explicit shownProductCodes.
  return assistantHistoryMentionsProductCode(recentMessages, product.code);
}

function detectGiftOccasionLabel(value: string) {
  const text = normalizeAssistantText(value);

  if (text.includes("cumple")) return "cumpleaños";
  if (text.includes("anivers")) return "aniversario";
  if (text.includes("navidad")) return "navidad";
  if (text.includes("amigo secreto")) return "amigo secreto";
  if (text.includes("madre")) return "día de la madre";
  if (text.includes("padre")) return "día del padre";
  if (text.includes("mama")) return "mamá";
  if (text.includes("papa")) return "papá";

  return null;
}

async function gatherProductsFromQueries(
  repository: ShopAssistantRepository,
  queries: string[],
  allowSensitiveProducts: boolean,
) {
  const seen = new Map<string, AssistantProductRecord>();

  for (const query of queries) {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      continue;
    }

    const products = await repository.searchVisibleProducts(trimmedQuery);
    for (const product of products) {
      if (!seen.has(product.id)) {
        seen.set(product.id, product);
      }
    }
  }

  return filterSensitiveProducts(Array.from(seen.values()), allowSensitiveProducts);
}

function buildGiftSearchQueries(
  message: string,
  recentConversation: string,
  giftIntent: GiftIntentResult,
) {
  const normalized = normalizeAssistantText(`${message} ${recentConversation}`);
  const queries = new Set<string>();
  const directSearch = extractSearchTerms(message);

  if (directSearch) {
    queries.add(directSearch);
  }

  giftIntent.keywords.forEach((keyword) => queries.add(keyword));

  for (const seed of GIFT_SEARCH_SEEDS) {
    queries.add(seed);
  }

  if (giftIntent.profile === "woman" || giftIntent.profile === "mother" || normalized.includes("para ella")) {
    queries.add("cuidado personal");
    queries.add("accesorios para celular");
  }

  if (giftIntent.profile === "man" || giftIntent.profile === "father" || normalized.includes("para el")) {
    queries.add("audifonos");
    queries.add("parlante");
  }

  if (
    giftIntent.profile === "gamer" ||
    giftIntent.profile === "student" ||
    normalized.includes("tecnolog") ||
    normalized.includes("gadget")
  ) {
    queries.add("smart watch");
    queries.add("audifonos");
    queries.add("parlante");
  }

  if (
    giftIntent.season === "mothers_day" ||
    normalized.includes("hogar") ||
    normalized.includes("casa")
  ) {
    queries.add("hogar");
    queries.add("cocina");
  }

  return Array.from(queries);
}

function formatProductAnswer(product: AssistantProductRecord, currencySymbol: string) {
  const unitPrice = Number(product.unitPrice);
  const wholesalePrice = product.wholesalePrice !== null ? Number(product.wholesalePrice) : null;
  const pricingLines = [
    `Precio unitario: ${formatCurrency(unitPrice, currencySymbol)}`,
    wholesalePrice
      ? `Mayorista desde ${product.wholesaleMinQty}: ${formatCurrency(wholesalePrice, currencySymbol)}`
      : null,
    `Stock: ${getAvailabilityLabel(product.stockUnits)}`,
  ].filter(Boolean);

  return `${product.name} (${product.code}). ${pricingLines.join(". ")}.`;
}

function createRealRepository(): ShopAssistantRepository {
  return {
    inferProductReference: inferShownProductReference,
    async getBaseData() {
      const [settings, categories] = await prisma.$transaction([
        prisma.storeSettings.findUnique({ where: { id: 1 } }),
        prisma.category.findMany({
          orderBy: { name: "asc" },
          select: { id: true, name: true, slug: true },
        }),
      ]);

      return {
        settings: {
          businessName: settings?.businessName ?? "Importaciones Super",
          currencySymbol: settings?.currencySymbol ?? "S/",
          supportHours: settings?.supportHours ?? DEFAULT_STORE_HOURS,
          messengerUrl: settings?.messengerUrl ?? PUBLIC_MESSENGER_URL,
          botProductCardLimit: settings?.botProductCardLimit ?? MAX_PRODUCTS,
          botMoreOptionsEnabled: settings?.botMoreOptionsEnabled ?? true,
          botCatalogActionEnabled: settings?.botCatalogActionEnabled ?? true,
        },
        categories,
      };
    },

    async findProductByCode(code) {
      const candidates = buildCodeCandidates(code);

      return prisma.product.findFirst({
        where: {
          ...salesGuard, OR: [
            ...candidates.map((candidate) => ({
              code: {
                equals: candidate,
                mode: "insensitive" as const,
              },
            })),
            ...candidates.map((candidate) => ({
              externalCode: {
                equals: candidate,
                mode: "insensitive" as const,
              },
            })),
            ...candidates.map((candidate) => ({
              externalId: {
                equals: candidate,
                mode: "insensitive" as const,
              },
            })),
          ],
        },
        select: ASSISTANT_PRODUCT_SELECT,
      });
    },

    async findBoomboxVariants() {
      // Include hidden and exhausted variants to distinguish a stockout from an unknown model.
      return prisma.product.findMany({
        where: { name: { contains: "boom", mode: "insensitive" }, OR: [
          { brand: { equals: "JBL", mode: "insensitive" } }, { name: { contains: "JBL", mode: "insensitive" } },
        ] },
        select: ASSISTANT_PRODUCT_SELECT,
        orderBy: { code: "asc" },
      });
    },

    async inferProductSearch(query) {
      return inferCatalogSearchIntentFromDatabase(query);
    },

    async inspectProductAvailability(query, message) {
      const evidence = assessProductAvailability(query, await loadCatalogIdentities(), message);
      if (!evidence) return null;
      // Refresh sale eligibility after the identity scan; do not quote a
      // cached price or a row that just became unavailable.
      const alternatives = evidence.alternativeIds.length ? await prisma.product.findMany({
        where: { ...salesGuard, id: { in: evidence.alternativeIds }, isVisible: true, stockUnits: { gt: 0 }, unitPrice: { gt: 0 } },
        select: ASSISTANT_PRODUCT_SELECT,
      }) : [];
      return { ...evidence, alternatives };
    },

    async searchVisibleProducts(query) {
      // A broad name must see every matching type before the three-card
      // preview is chosen. An early 80-row cutoff can hide an entire use.
      const searchLimit = productQueryTerms(query).length <= 2 ? Number.POSITIVE_INFINITY : MAX_SEARCH_CANDIDATES;
      const { ids, query: resolvedQuery } = await searchCatalogIdentity(query, searchLimit);
      if (!ids.length) return [];
      const products = await prisma.product.findMany({
        where: { ...salesGuard, id: { in: ids }, isVisible: true, stockUnits: { gt: 0 }, unitPrice: { gt: 0 } },
        select: ASSISTANT_PRODUCT_SELECT,
      });
      return products.filter(product => matchesProductQuery(product, resolvedQuery))
        .sort((left, right) => scoreAssistantProduct(right, resolvedQuery) - scoreAssistantProduct(left, resolvedQuery)
          || left.code.localeCompare(right.code, "es", { numeric: true }));
    },

    async searchUnavailableProducts(query) {
      const { unavailableIds, query: resolvedQuery } = await searchCatalogIdentity(query, MAX_SEARCH_CANDIDATES);
      if (!unavailableIds.length) return [];
      const products = await prisma.product.findMany({
        where: { ...salesGuard, id: { in: unavailableIds } },
        select: ASSISTANT_PRODUCT_SELECT,
      });
      return products.filter(product => matchesProductQuery(product, resolvedQuery))
        .sort((left, right) => scoreAssistantProduct(right, resolvedQuery) - scoreAssistantProduct(left, resolvedQuery));
    },

    async getFeaturedProducts() {
      return prisma.product.findMany({
        where: {
          ...salesGuard, isVisible: true,
          stockUnits: { gt: 0 },
          isFeatured: true,
          AND: [buildRealProductPhotoWhere()],
        },
        orderBy: [{ updatedAt: "desc" }],
        take: MAX_PRODUCTS,
        select: ASSISTANT_PRODUCT_SELECT,
      });
    },

    async getCategoryProducts(categoryId) {
      return prisma.product.findMany({
        where: {
          ...salesGuard, isVisible: true,
          stockUnits: { gt: 0 },
          categoryId,
          AND: [buildRealProductPhotoWhere()],
        },
        orderBy: [{ isFeatured: "desc" }, { updatedAt: "desc" }],
        // Continuations can exclude the current visual page, so retain a
        // bounded candidate set instead of losing every item after the first
        // four before the assistant can choose the next cards.
        take: MAX_SEARCH_CANDIDATES,
        select: ASSISTANT_PRODUCT_SELECT,
      });
    },

    async getRelatedProducts(product) {
      return prisma.product.findMany({
        where: {
          id: { not: product.id },
          ...salesGuard, isVisible: true,
          stockUnits: { gt: 0 },
          AND: [buildRealProductPhotoWhere()],
          ...(product.categoryId
            ? { categoryId: product.categoryId }
            : product.category
              ? { category: product.category }
              : {}),
        },
        orderBy: [{ isFeatured: "desc" }, { updatedAt: "desc" }],
        take: MAX_PRODUCTS,
        select: ASSISTANT_PRODUCT_SELECT,
      });
    },
  };
}

export function createShopAssistantService(repository: ShopAssistantRepository) {
  return async function answer(input: {
    message: string;
    browsingCatalog?: boolean;
    productContextCode?: string | null;
    contextCategorySlug?: string | null;
    recentMessages?: Array<{ role: "assistant" | "user"; text: string }>;
    /** Product cards the trusted channel already delivered visually. */
    shownProductCodes?: string[];
    /** Web storefronts can show a wider, scrollable product collection. */
    maxProductCards?: number;
  }): Promise<ShopAssistantReply> {
    const generation = requestedBoomboxGeneration(input.message, input.recentMessages);
    if (generation && repository.findBoomboxVariants) {
      const [candidates, { settings }] = await Promise.all([repository.findBoomboxVariants(), repository.getBaseData()]);
      const variants = candidates.filter(product => isJblBoomboxVariant(product, generation));
      const available = variants.filter(isSaleableProduct);
      const model = `JBL Boombox ${generation}`;
      if (!available.length) {
        const exhausted = variants.length > 0 && variants.every(product => product.stockUnits <= 0);
        return {
          text: exhausted ? `El ${model} está agotado por el momento.` : `Por ahora no tengo el ${model} disponible en el catálogo.`,
          meta: { intent: "product-unavailable", usedOllama: false },
        };
      }
      const products = available.slice(0, productCardLimit(settings)).map(product => mapAssistantProduct(product, settings.currencySymbol));
      const price = products[0].unitPrice;
      const samePrice = available.every(product => Number(product.unitPrice) === products[0].unitPriceValue);
      const options = available.slice(0, 8).map(product => {
        const suffix = product.name.split(/\bboom[ -]?box\s*\d+\b/i)[1]?.trim();
        const colorInCode = /-(blanco|negro|azul|rojo|purpura|camuflado)$/i.exec(product.code)?.[1];
        const variant = suffix || colorInCode || product.code;
        return samePrice ? variant : `${variant} — ${formatCurrency(Number(product.unitPrice), settings.currencySymbol)}`;
      });
      return {
        text: `Sí, tenemos el ${model} en stock${samePrice ? ` a ${price} por unidad` : ""}. Opciones disponibles: ${options.join(", ")}.`,
        products,
        contextProductCode: available.length === 1 ? available[0].code : null,
        meta: { intent: "exact-model", usedOllama: false },
      };
    }
    let shownContextProducts: AssistantProductRecord[] | null = null;
    let resolvedShownCode: string | null = null;
    const pendingType = hasPendingProductTypeClarification(input.recentMessages);
    if (pendingType) input = { ...input, productContextCode: null };
    // A remembered card is only relevant while the customer is still asking
    // about it. A fresh product request must not inherit that card's identity.
    if (input.productContextCode && !extractProductCode(input.message)) {
      const remembered = await repository.findProductByCode(input.productContextCode);
      if (!remembered || !productContextMatchesMessage(input.message, remembered)) input = { ...input, productContextCode: null };
    }
    // Messenger retains the exact codes of delivered product images even
    // when the visible caption contains no name. Resolve against those codes.
    if (!pendingType && !input.productContextCode && !extractProductCode(input.message) && input.shownProductCodes?.length) {
      const shown = await Promise.all([...new Set(input.shownProductCodes)].slice(0, 5)
        .map(code => repository.findProductByCode(code)));
      const candidates = shown.filter((product): product is AssistantProductRecord => Boolean(product));
      const reference = await resolveShownProductReference(input, candidates, repository.inferProductReference);
      if (reference?.status === "matched" && reference.code) {
        resolvedShownCode = reference.code;
      } else if (reference?.status === "ambiguous") {
        const searchClarification = candidates.map(({ code, name }) => ({ code, name }));
        return {
          text: `¿De cuál de estos productos deseas el precio o detalle: ${searchClarification.map(p => `${p.name} (${p.code})`).join(" o ")}?`,
          searchClarification,
          meta: { intent: "product_clarification", usedOllama: false },
        };
      } else if (!/\b(mas|otro|otra|otros|otras|similar|alternativa)\b/.test(normalizeAssistantText(input.message))) {
        const matching = candidates.filter(product => productContextMatchesMessage(input.message, product));
        if (matching.length === 1) {
          if (isProductPriceQuestion(input.message) && matchesProductQuery(matching[0], extractSearchTerms(input.message))) {
            resolvedShownCode = matching[0].code;
          } else input = { ...input, productContextCode: matching[0].code };
        } else if (matching.length > 1) shownContextProducts = matching;
      }
    }
    const trimmedMessage = input.message.trim();
    const normalized = normalizeAssistantText(trimmedMessage);
    const baseData = await repository.getBaseData();
    const requestedWebCardLimit = Number(input.maxProductCards);
    const maxProducts = Number.isFinite(requestedWebCardLimit)
      ? Math.max(1, Math.min(12, Math.floor(requestedWebCardLimit)))
      : productCardLimit(baseData.settings);
    const recentCustomerConversation = (input.recentMessages ?? [])
      .filter((item) => item.role === "user")
      .map((item) => normalizeAssistantText(item.text))
      .filter(Boolean)
      .join(" ");
    const recentCustomerQuery = latestCustomerProductQuery(input.recentMessages);
    const priorConversationState = deriveConversationProductState(input.recentMessages, "");
    const rawConversationState = deriveConversationProductState(input.recentMessages, trimmedMessage);
    // Resolve only concrete selected lines. This lets a model reference such
    // as "Clip 5" attach to the earlier JBL-speaker line without pulling that
    // line's constraints into a fan added with "también".
    const selectedLines = rawConversationState.lines.filter((line) => line.status === "selected");
    const resolvedSelections = await Promise.all(selectedLines.map(async (line) => {
      const product = (await repository.searchVisibleProducts(line.query)).find((candidate) =>
        candidate.stockUnits > 0 && Number(candidate.unitPrice) > 0 && candidate.isVisible !== false && matchesProductQuery(candidate, line.query),
      );
      return product
        ? {
          lineId: line.id,
          code: product.code,
          name: product.name,
          brand: product.brand,
          category: product.category,
          quantity: line.quantity,
          product,
        }
        : null;
    }));
    const conversationState = reconcileConversationProductSelections(
      rawConversationState,
      resolvedSelections.filter((selection): selection is NonNullable<typeof selection> => Boolean(selection)),
    );
    const selectedQuoteLines = resolvedSelections
      .filter((selection): selection is NonNullable<typeof selection> => Boolean(selection))
      .map((selection) => ({
        product: selection.product,
        quantity: selection.quantity ?? 1,
      }));
    const activeProductLine = conversationState.activeLineId
      ? conversationState.lines.find((line) => line.id === conversationState.activeLineId) ?? null
      : null;
    const useConversationContext =
      conversationState.turnKind === "line-follow-up" &&
      shouldUseConversationContext(trimmedMessage, recentCustomerQuery);
    const hasMultipleNewProductLines = rawConversationState.lines.length > priorConversationState.lines.length + 1;
    const clarifiedQuery = resolveProductSearchContext(trimmedMessage, input.recentMessages);
    const assistantScope = clarifiedQuery ?? (activeProductLine && hasMultipleNewProductLines &&
      (conversationState.turnKind === "new-search" || conversationState.turnKind === "product-selection")
      ? activeProductLine.query
      : useConversationContext
        ? `${trimmedMessage} ${recentCustomerQuery}`.trim()
        : trimmedMessage);

    if (!trimmedMessage) {
      return {
        text: `Puedo ayudarte a buscar productos por nombre, categoría, ofertas o compras en ${baseData.settings.businessName}.`,
        quickActions: buildQuickActions([
          { label: "Ver ofertas", href: "/?featured=1", accent: true },
          { label: "Buscar catálogo", href: "/?focus=search" },
        ]),
        suggestedPrompts: buildDefaultPrompts(),
      };
    }

    const matchedCategory = baseData.categories.find((category) => {
      const normalizedName = normalizeAssistantText(category.name);
      const normalizedSlug = category.slug.replace(/-/g, " ");
      return (
        normalized.includes(normalizedName) ||
        normalized.includes(normalizedSlug) ||
        assistantScope.includes(normalizedName) ||
        assistantScope.includes(normalizedSlug)
      );
    });
    const contextCategory =
      matchedCategory ??
      (useConversationContext
        ? baseData.categories.find((category) => category.slug === input.contextCategorySlug)
        : null) ??
      null;
    const productFocus = detectProductFocus(assistantScope);
    const giftIntent = detectGiftIntent(assistantScope);
    // Promotional-source words are context only. They must never divert a
    // customer away from the product they are asking Super Bot to find.
    const productSearchTerms = extractSearchTerms(
      assistantScope.replace(/\b(oferta|ofertas|promo|promocion|promociones|destacado|destacados|tiktok|tik tok|video)\b/gi, " "),
    );
    const searchTerms = productSearchTerms || extractSearchTerms(assistantScope);

    const wantsCategories = /(categoria|categorias|rubro|rubros|seccion|secciones)/.test(
      normalized,
    );
    const deliveryRequested = /\b(envio|envios|delivery|entrega|despacho|shalom|provincia|agencia)\b/.test(normalized);
    // A delivery or payment question only becomes a service-only answer when
    // no catalog identity remains.  A message such as “hacen delivery del
    // cooler Glacier” must find the product first and answer both concerns.
    const wantsSupport =
      !productFocus &&
      productSearchTerms.length === 0 &&
      /\b(messenger|contacto|horario|hora|pedido|comprar|compra|envio|entrega|delivery|pago|cotizacion|cotizar)\b/.test(
        normalized,
      );
    const deliveryAdvisorNote = deliveryRequested
      ? " Hacemos delivery en Lima y envíos a todo el Perú. El costo de delivery a tu zona lo cotiza un asesor."
      : "";
    const wantsGift = !productFocus && giftIntent.isGiftIntent;
    const wantsSimilar = /(similar|parecid|alternativ|relacionad)/.test(normalized);
    const wantsCheaper = /(barat|econom|menor precio|menos precio|mas barato|más barato)/.test(
      normalized,
    );
    const wantsStock = /(stock|disponible|disponibilidad|queda|quedan|tienes|hay)/.test(
      normalized,
    );
    const wantsContinuation = /(mas|más|otra|otro|otras|otros|ver mas|ver más|muestrame mas|muestrame más)/.test(
      normalized,
    );
    // A reference resolved from delivered cards can include a name or a typo.
    // Only the older, unverified conversation context needs the follow-up filter.
    const code = extractProductCode(trimmedMessage) ?? resolvedShownCode ??
      (isProductContextFollowUp(trimmedMessage) ? input.productContextCode : null) ??
      null;
    const budget = extractBudget(trimmedMessage);
    // Quantity belongs to the focused purchase line. A prior "tres Clip 5"
    // must not price a new fan line as three units simply because both were
    // written in the same message.
    const quantity = activeProductLine?.quantity ?? extractQuantity(trimmedMessage);
    const wantsNextOptions =
      useConversationContext &&
      wantsContinuation &&
      !wantsSimilar &&
      !wantsCheaper &&
      budget === null &&
      quantity === null;
    const allowSensitiveProducts = isAdultIntent(assistantScope);

    // Delivery is a short, bounded conversational flow. The location answer
    // must not be treated as a new product query nor resurrect the last card.
    if (isAwaitingDeliveryLocation(input.recentMessages)) {
      return {
        text: isLimaLocationReply(trimmedMessage)
          ? "Perfecto. Indícame el distrito de Lima para que un asesor confirme la cobertura y el costo de delivery."
          : "Gracias. Un asesor confirmará la cobertura y el costo de delivery para tu zona antes del pago.",
        quickActions: buildQuickActions([
          { label: "Hablar con un asesor", href: baseData.settings.messengerUrl, accent: true },
        ]),
        meta: { intent: "shipping", usedOllama: false },
      };
    }

    if (
      deliveryRequested &&
      !productSearchTerms &&
      !/\b(?:pedido|pedidos|comprar|compra|cotizacion|cotizar)\b/.test(normalized)
    ) {
      return {
        text: "Hacemos delivery en Lima y envíos a todo el Perú. Indícame el distrito o ciudad para que un asesor confirme la cobertura y el costo antes del pago.",
        quickActions: buildQuickActions([
          { label: "Hablar con un asesor", href: baseData.settings.messengerUrl, accent: true },
        ]),
        meta: { intent: "shipping", usedOllama: false },
      };
    }
    const contextProduct = code ? await repository.findProductByCode(code) : null;
    const productSearchInference =
      !code && !budget && !quantity && searchTerms && repository.inferProductSearch
        ? await repository.inferProductSearch(searchTerms)
        : null;

    if (productSearchInference?.kind === "clarification") {
      return buildCatalogInferenceClarification(productSearchInference);
    }

    const resolvedSearchTerms = productSearchInference?.kind === "resolved"
      ? productSearchInference.query
      : searchTerms;
    const inferenceLead = catalogInferenceLead(productSearchInference);

    const unavailableReply = async (): Promise<ShopAssistantReply> => {
      if (!repository.inspectProductAvailability || !resolvedSearchTerms || wantsNextOptions) return { text: "" };
      const evidence = await repository.inspectProductAvailability(resolvedSearchTerms, trimmedMessage);
      if (!evidence) return { text: "" };
      const alternatives = filterSensitiveProducts(evidence.alternatives.filter(isSaleableProduct), allowSensitiveProducts).slice(0, MAX_PRODUCTS);
      const availability = evidence.kind === "out-of-stock"
        ? `Por ahora no tenemos ${evidence.label} en stock.`
        : `Por ahora no tenemos ${evidence.label} disponibles en nuestro catálogo.`;
      const alternativeNames = alternatives.map(product => {
        const name = product.name.includes(product.code) ? product.name : `${product.name} (${product.code})`;
        return `${name} a ${formatCurrency(Number(product.unitPrice), baseData.settings.currencySymbol)}`;
      });
      const alternativeText = alternatives.length
        ? ` Como alternativa para el mismo uso, tenemos ${alternativeNames.join("; ")}. ${alternatives.length === 1 ? "¿Te interesa esta alternativa?" : "¿Te interesa alguna de estas alternativas?"}`
        : " Puedes consultar por otro producto.";
      return {
        text: availability + alternativeText,
        products: alternatives.length ? alternatives.map(product => mapAssistantProduct(product, baseData.settings.currencySymbol)) : undefined,
        contextProductCode: null,
        meta: { intent: "product-unavailable", usedOllama: false },
      };
    };

    if (matchedCategory && !wantsSupport && !code && matchesProductQuery({ name: matchedCategory.name }, resolvedSearchTerms)) {
      const matchedProducts = narrowProductsToKnownUse(resolvedSearchTerms, (shownContextProducts ?? await repository.searchVisibleProducts(resolvedSearchTerms)).filter(product => product.stockUnits > 0 && Number(product.unitPrice) > 0 && product.isVisible !== false && matchesProductQuery(product, resolvedSearchTerms)));
      const clarification = buildProductTypeClarification(resolvedSearchTerms, matchedProducts, input.browsingCatalog);
      if (clarification) return clarification;
      const products = matchedProducts.slice(0, maxProducts);
      return {
        ...(input.browsingCatalog && (productQueryTerms(resolvedSearchTerms).length <= 2 || matchedProducts.length < MAX_SEARCH_CANDIDATES)
          ? { catalogMatchCount: matchedProducts.length } : {}),
        text: products.length
          ? `${inferenceLead}En ${matchedCategory.name} encontré estas opciones para empezar rápido.`
          : `${inferenceLead}La categoría ${matchedCategory.name} existe, pero ahora no tiene productos visibles.`,
        contextCategorySlug: matchedCategory.slug,
        products: products.map((product) =>
          mapAssistantProduct(product, baseData.settings.currencySymbol),
        ),
        channelActions: buildRecommendationChannelActions(
          baseData.settings,
          resolvedSearchTerms,
          matchedProducts.length > products.length,
        ),
        quickActions: buildQuickActions([
          {
            label: `Ver ${matchedCategory.name}`,
            href: `/?category=${encodeURIComponent(matchedCategory.slug)}`,
            accent: true,
          },
          { label: "Ver ofertas", href: "/?featured=1" },
        ]),
        suggestedPrompts: [
          `Busca ${matchedCategory.name} por nombre`,
          "¿Qué ofertas hay?",
          "¿Cómo envío mi pedido?",
        ],
      };
    }

    if (contextCategory && wantsContinuation && !wantsSupport && !resolvedSearchTerms) {
      const categoryProducts = await repository.getCategoryProducts(contextCategory.id);
      const products = wantsNextOptions
        ? categoryProducts.filter((product) => !wasProductAlreadyShown(
          product,
          input.shownProductCodes,
          input.recentMessages,
        ))
        : categoryProducts;
      const visibleProducts = products.slice(0, maxProducts);
      return {
        text: visibleProducts.length
          ? `Sigo en ${contextCategory.name}. Estas son más opciones dentro de esa línea.`
          : `Ahora mismo no veo más productos visibles en ${contextCategory.name}.`,
        contextCategorySlug: contextCategory.slug,
        products: visibleProducts.map((product) =>
          mapAssistantProduct(product, baseData.settings.currencySymbol),
        ),
        channelActions: buildRecommendationChannelActions(
          baseData.settings,
          contextCategory.name,
          products.length > visibleProducts.length,
        ),
        quickActions: buildQuickActions([
          {
            label: `Ver ${contextCategory.name}`,
            href: `/?category=${encodeURIComponent(contextCategory.slug)}`,
            accent: true,
          },
          { label: "Ver ofertas", href: "/?featured=1" },
        ]),
        suggestedPrompts: [
          "Buscar por nombre",
          "¿Cómo cotizo mi pedido?",
          "Muéstrame ofertas",
        ],
      };
    }

    if (wantsCategories) {
      const topCategories = baseData.categories.slice(0, 6);
      return {
        text: topCategories.length
          ? `Estas son algunas categorías activas del catálogo: ${topCategories.map((item) => item.name).join(", ")}.`
          : "Todavía no hay categorías activas configuradas.",
        quickActions: topCategories.map((category, index) => ({
          label: category.name,
          href: `/?category=${encodeURIComponent(category.slug)}`,
          accent: index === 0,
        })),
        suggestedPrompts: [
          "Muéstrame ofertas",
          "Buscar por nombre",
          "¿Cómo hago mi pedido?",
        ],
      };
    }

    const wantsOrderSummary = /\b(?:hacer(?:\s+el)?\s+pedido|hacer(?:\s+una)?\s+cotizacion|cotizar|cotizacion|resumen(?:\s+del)?\s+pedido|quiero\s+pedir)\b/.test(normalized);
    if (wantsOrderSummary && selectedQuoteLines.length > 1) {
      const unavailable = selectedQuoteLines.find(({ product }) =>
        product.isVisible === false || product.stockUnits <= 0 || Number(product.unitPrice) <= 0,
      );
      if (unavailable) return unavailableProductReply(unavailable.product, baseData.settings.messengerUrl);

      const mergedLines = Array.from(selectedQuoteLines.reduce((byCode, line) => {
        const existing = byCode.get(line.product.code);
        if (existing) existing.quantity += line.quantity;
        else byCode.set(line.product.code, { ...line });
        return byCode;
      }, new Map<string, { product: AssistantProductRecord; quantity: number }>()).values());

      return multiProductQuoteReply(
        mergedLines,
        baseData.settings.currencySymbol,
        baseData.settings.messengerUrl,
      );
    }

    if (wantsSupport) {
      return {
        text:
          `Puedes armar el carrito, revisar si ya aplica el precio mayorista y luego registrar tu cotización o enviar pedido desde la tienda. ` +
          `Horario de atención: ${baseData.settings.supportHours.replace(/\.$/, "")}. ` +
          "Si necesitas confirmar entrega o pago, un asesor puede continuar por Messenger.",
        quickActions: buildQuickActions([
          { label: "Ir al catálogo", href: "/?focus=search", accent: true },
          { label: "Cotizar pedido", href: "/?drawer=cart" },
          { label: "Messenger", href: baseData.settings.messengerUrl },
          { label: "Ver ofertas", href: "/?featured=1" },
        ]),
        suggestedPrompts: [
          "Busca un producto por nombre",
          "Muéstrame productos destacados",
          "¿Qué categorías tienes?",
        ],
      };
    }

    if (wantsGift) {
      const giftHasUsefulSpecificity =
        giftIntent.profile !== "generic" ||
        giftIntent.season !== "none" ||
        giftIntent.keywords.some((keyword) => normalized.includes(keyword));

      if (!budget && !quantity && !giftHasUsefulSpecificity) {
        return {
          text:
            "Puedo afinar mejor el regalo si me dices presupuesto, para quién es o qué tipo de producto prefieres.",
          quickActions: buildQuickActions([
            { label: "Buscar ideas", href: "/?focus=search", accent: true },
            { label: "Ver ofertas", href: "/?featured=1" },
            { label: "Messenger", href: baseData.settings.messengerUrl },
          ]),
          suggestedPrompts: [
            "Regalo para ella con presupuesto",
            "Regalo para él con presupuesto",
            "Algo para regalar por cumpleaños",
          ],
        };
      }

      const giftQueries = buildGiftSearchQueries(
        trimmedMessage,
        useConversationContext ? recentCustomerConversation : "",
        giftIntent,
      );
      const giftProducts = await gatherProductsFromQueries(
        repository,
        giftQueries,
        allowSensitiveProducts,
      );
      const candidateProducts =
        giftIntent.profile === "father"
          ? giftProducts.filter((product) => isFatherGiftProduct(product))
          : giftProducts;
      const rankedGiftProducts = candidateProducts
        .slice()
        .sort(
          (left, right) =>
            scoreGiftProduct(right, giftQueries.join(" "), giftIntent) -
            scoreGiftProduct(left, giftQueries.join(" "), giftIntent),
        );
      const bestGiftScore = rankedGiftProducts.length
        ? scoreGiftProduct(rankedGiftProducts[0], giftQueries.join(" "), giftIntent)
        : 0;

      if (giftIntent.profile === "father" && rankedGiftProducts.length === 0) {
        return {
          text:
            "No encontré una opción ideal para papá con esos filtros. Puedes probar con parlantes, relojes, audífonos, cargadores o herramientas.",
          quickActions: buildQuickActions([
            { label: "Parlantes", href: "/?q=parlante", accent: true },
            { label: "Audífonos", href: "/?q=audifonos" },
            { label: "Relojes", href: "/?q=reloj" },
            { label: "Messenger", href: baseData.settings.messengerUrl },
          ]),
          suggestedPrompts: [
            "parlantes para papá",
            "audífonos para papá",
            "reloj para papá",
            "hasta 100 soles",
          ],
        };
      }

      if (!budget && !quantity && bestGiftScore < 18) {
        return {
          text:
            "Puedo afinarlo mejor si me dices presupuesto, para quién es o qué tipo de regalo buscas.",
          quickActions: buildQuickActions([
            { label: "Buscar ideas", href: "/?focus=search", accent: true },
            { label: "Ver ofertas", href: "/?featured=1" },
            { label: "Messenger", href: baseData.settings.messengerUrl },
          ]),
          suggestedPrompts: [
            "Algo para regalar por cumpleaños",
            "Regalo para ella con presupuesto",
            "Regalo para él con presupuesto",
          ],
        };
      }
      const sortedGiftProducts = budget
        ? sortProductsForBudget(rankedGiftProducts, giftQueries.join(" "), budget)
        : quantity
          ? sortProductsForQuantity(rankedGiftProducts, quantity, giftQueries.join(" "))
          : rankedGiftProducts.slice(0, maxProducts);
      const visibleGiftProducts = sortedGiftProducts.slice(0, maxProducts);
      const opening = buildGiftReply(giftIntent, visibleGiftProducts);
      const occasionLabel = detectGiftOccasionLabel(assistantScope);

      return {
        text: budget
          ? `${occasionLabel ? `Para ${occasionLabel}, ` : ""}${opening} La mejor opción cercana a ${formatCurrency(budget, baseData.settings.currencySymbol)} es la primera de la lista.`
          : `${occasionLabel ? `Para ${occasionLabel}, ` : ""}${opening}`,
        products: visibleGiftProducts.map((product) =>
          mapAssistantProduct(product, baseData.settings.currencySymbol),
        ),
        channelActions: buildRecommendationChannelActions(
          baseData.settings,
          giftQueries[0] ?? trimmedMessage,
          sortedGiftProducts.length > visibleGiftProducts.length,
        ),
        quickActions: buildQuickActions([
          { label: "Buscar más ideas", href: "/?focus=search", accent: true },
          { label: "Ver ofertas", href: "/?featured=1" },
          { label: "Messenger", href: baseData.settings.messengerUrl },
        ]),
        suggestedPrompts: [
          budget
            ? `Algo para regalar ${giftIntent.season !== "none" ? "por temporada" : "por cumpleaños"} con menos de ${formatCurrency(budget, baseData.settings.currencySymbol)}`
            : "Algo para regalar por cumpleaños",
          "Algo útil para oficina",
          "Algo para ella",
        ],
      };
    }

    if (contextProduct && quantity && !wantsSupport) {
      if (!isSaleableProduct(contextProduct)) {
        return {
          text: `${contextProduct.name} existe, pero no está disponible ahora. Te busco una alternativa visible.`,
          contextProductCode: contextProduct.code,
          quickActions: buildQuickActions([
            { label: "Buscar similares", href: `/?q=${encodeURIComponent(contextProduct.category ?? contextProduct.name)}`, accent: true },
            { label: "Messenger", href: baseData.settings.messengerUrl },
          ]),
          suggestedPrompts: ["Muéstrame algo similar", "Más barato", "¿Cómo cotizo?"],
        };
      }

      if (quantity > contextProduct.stockUnits) return {
        text: "Para " + contextProduct.code + " hay " + contextProduct.stockUnits + " unidades disponibles. ¿Cuántas necesitas?",
        contextProductCode: contextProduct.code, meta: { intent: "stock-limit" },
      };
      const effectivePrice = getEffectivePrice(contextProduct, quantity);
      const total = effectivePrice * quantity;
      const wholesaleNote =
        contextProduct.wholesalePrice !== null && quantity >= contextProduct.wholesaleMinQty
          ? `Ya aplica mayorista: ${formatCurrency(effectivePrice, baseData.settings.currencySymbol)} c/u.`
          : contextProduct.wholesalePrice !== null
            ? `Para mayorista necesitas ${contextProduct.wholesaleMinQty} unidades.`
            : "Este producto mantiene precio unitario.";

      return {
        text: `La mejor opción es ${contextProduct.name}. ${wholesaleNote} Total estimado por ${quantity}: ${formatCurrency(total, baseData.settings.currencySymbol)}.`,
        contextProductCode: contextProduct.code,
        contextCategorySlug: contextProduct.categoryId
          ? baseData.categories.find((category) => category.id === contextProduct.categoryId)?.slug ?? null
          : null,
        products: [
          mapAssistantProduct(
            withRecommendation(
              contextProduct,
              getSalesReason(
                contextProduct,
                { budget, quantity },
                baseData.settings.currencySymbol,
              ),
              quantity,
            ),
            baseData.settings.currencySymbol,
          ),
        ],
        quickActions: buildQuickActions([
          { label: "Abrir carrito", href: "/?drawer=cart", accent: true },
          { label: "Ver producto", href: `/producto/${encodeURIComponent(contextProduct.slug)}` },
        ]),
        suggestedPrompts: ["Muéstrame algo más barato", "Mejor uno con bluetooth", "¿Cómo compro?"],
      };
    }

    if (contextProduct && wantsSimilar) {
      const related = filterSensitiveProducts(
        await repository.getRelatedProducts(contextProduct),
        allowSensitiveProducts,
      );
      return {
        text: related.length
          ? `La mejor alternativa cercana a ${contextProduct.name} es ${related[0].name}.`
          : `No encontré productos similares visibles para ${contextProduct.name} en este momento.`,
        contextProductCode: contextProduct.code,
        contextCategorySlug: contextProduct.categoryId
          ? baseData.categories.find((category) => category.id === contextProduct.categoryId)?.slug ?? null
          : null,
        products: applySalesRecommendations(
          related,
          { budget, quantity },
          baseData.settings.currencySymbol,
        ).map((product) =>
          mapAssistantProduct(product, baseData.settings.currencySymbol),
        ),
        quickActions: buildQuickActions([
          {
            label: "Ver producto base",
            href: `/producto/${encodeURIComponent(contextProduct.slug)}`,
            accent: true,
          },
          { label: "Ver ofertas", href: "/?featured=1" },
        ]),
        suggestedPrompts: [
          "¿Y por mayor cuánto cuesta?",
          "¿Cómo envío mi pedido?",
          "Buscar por nombre",
        ],
      };
    }

    if (contextProduct && wantsCheaper && !wantsSupport) {
      const alternativeQuery =
        extractSearchTerms(contextProduct.description ?? contextProduct.name) ||
        extractSearchTerms(contextProduct.name) ||
        contextProduct.category ||
        contextProduct.name;
      const related = filterSensitiveProducts(
        await repository.searchVisibleProducts(alternativeQuery),
        allowSensitiveProducts,
      )
        .filter((product) => product.id !== contextProduct.id)
        .filter((product) => getProductUnitPrice(product) < getProductUnitPrice(contextProduct))
        .sort((left, right) => getProductUnitPrice(left) - getProductUnitPrice(right))
        .slice(0, maxProducts);

      return {
        text: related.length
          ? `La mejor opción más barata es ${related[0].name} a ${formatCurrency(getProductUnitPrice(related[0]), baseData.settings.currencySymbol)}. También puedes considerar estas alternativas.`
          : `No encontré una opción más barata visible que ${contextProduct.name} en la misma línea.`,
        contextProductCode: related[0]?.code ?? contextProduct.code,
        contextCategorySlug: contextProduct.categoryId
          ? baseData.categories.find((category) => category.id === contextProduct.categoryId)?.slug ?? null
          : null,
        products: applySalesRecommendations(
          related,
          { budget, quantity },
          baseData.settings.currencySymbol,
        ).map((product) =>
          mapAssistantProduct(product, baseData.settings.currencySymbol),
        ),
        quickActions: buildQuickActions([
          { label: "Ver resultados", href: `/?q=${encodeURIComponent(contextProduct.category ?? contextProduct.name)}`, accent: true },
          { label: "Abrir carrito", href: "/?drawer=cart" },
        ]),
        suggestedPrompts: ["Mejor uno con bluetooth", "Quiero 12 unidades", "¿Cómo cotizo?"],
      };
    }

    if (contextProduct) {
      if (!isSaleableProduct(contextProduct)) {
        return unavailableProductReply(contextProduct, baseData.settings.messengerUrl);
      }

      const stockWarning =
        wantsStock && contextProduct.stockUnits <= 12
          ? contextProduct.stockUnits <= 0
            ? " Ojo: el catálogo sincronizado lo marca sin stock."
            : " Ojo: el stock está bajo, conviene confirmar antes de cerrar el pedido."
          : "";
      return {
        text: `${formatProductAnswer(contextProduct, baseData.settings.currencySymbol)}${stockWarning}${deliveryAdvisorNote}`,
        meta: { intent: "product-detail", usedOllama: false },
        contextProductCode: contextProduct.code,
        contextCategorySlug: contextProduct.categoryId
          ? baseData.categories.find((category) => category.id === contextProduct.categoryId)?.slug ?? null
          : null,
        products: [mapAssistantProduct(contextProduct, baseData.settings.currencySymbol)],
        quickActions: buildQuickActions([
          {
            label: "Ver producto",
            href: `/producto/${encodeURIComponent(contextProduct.slug)}`,
            accent: true,
          },
          { label: "Ir al catálogo", href: `/?q=${encodeURIComponent(contextProduct.code)}` },
        ]),
        suggestedPrompts: [
          "¿Y por mayor cuánto cuesta?",
          "¿Hay algo similar?",
          "¿Cómo envío mi pedido?",
        ],
      };
    }

    if ((resolvedSearchTerms || shownContextProducts?.length) && !contextProduct) {
      const matchedProducts = filterSensitiveProducts(
        shownContextProducts ?? await repository.searchVisibleProducts(resolvedSearchTerms),
        allowSensitiveProducts,
      );
      if (!matchedProducts.length && repository.searchUnavailableProducts) {
        const unavailable = filterSensitiveProducts(
          await repository.searchUnavailableProducts(resolvedSearchTerms),
          allowSensitiveProducts,
        )[0];
        if (unavailable) return unavailableProductReply(unavailable, baseData.settings.messengerUrl);
      }
      // The customer explicitly asked for another page. Never repeat cards
      // whose images the channel has already delivered. `shownProductCodes`
      // is authoritative; caption matching preserves behavior for a bridge
      // still finishing its no-caption rollout.
      const products = wantsNextOptions
        ? matchedProducts.filter((product) => !wasProductAlreadyShown(
          product,
          input.shownProductCodes,
          input.recentMessages,
        ))
        : matchedProducts;
      const focusedProducts =
        productFocus && products.length
          ? products.filter((product) => productMatchesFocus(product, productFocus))
          : products;
      let productsForRanking = productFocus ? focusedProducts : products;
      let resultQuery = resolvedSearchTerms;
      let broadenedFocus = false;

      if (
        productFocus &&
        !productsForRanking.length &&
        canBroadenVagueProductFocus(resolvedSearchTerms, productFocus)
      ) {
        const focusQuery = productFocus.aliases[0];
        const broadProducts = filterSensitiveProducts(
          await repository.searchVisibleProducts(focusQuery),
          allowSensitiveProducts,
        )
          .filter((product) => matchesProductQuery(product, focusQuery))
          .filter((product) => productMatchesFocus(product, productFocus));

        if (broadProducts.length) {
          productsForRanking = broadProducts;
          resultQuery = focusQuery;
          broadenedFocus = true;
        }
      }

      if (productFocus && !productsForRanking.length) {
        return unavailableReply();
      }

      productsForRanking = narrowProductsToKnownUse(resultQuery, productsForRanking);
      const clarification = buildProductTypeClarification(resultQuery, productsForRanking, input.browsingCatalog);
      if (clarification) return clarification;
      const sortedProducts = quantity
        ? sortProductsForQuantity(productsForRanking, quantity, resultQuery, productFocus)
        : budget
          ? sortProductsForBudget(productsForRanking, resultQuery, budget, productFocus)
          : productsForRanking;
      const visibleProducts = sortedProducts.slice(0, maxProducts);
      const recommendedProducts = applySalesRecommendations(
        visibleProducts,
        { budget, quantity },
        baseData.settings.currencySymbol,
      );

      if (visibleProducts.length === 1) {
        const product = visibleProducts[0];
        return {
          text: `${broadenedFocus
            ? `${inferenceLead}Sí, tenemos ${getProductFocusLabel(productFocus!)} disponibles.`
            : budget
            ? `${inferenceLead}La opción más cercana a ${formatCurrency(budget, baseData.settings.currencySymbol)} es: ${formatProductAnswer(product, baseData.settings.currencySymbol)}`
            : `${inferenceLead}${formatProductAnswer(product, baseData.settings.currencySymbol)}`}${deliveryAdvisorNote}`,
          contextProductCode: product.code,
          contextCategorySlug: product.categoryId
            ? baseData.categories.find((category) => category.id === product.categoryId)?.slug ?? null
            : null,
          products: [mapAssistantProduct(product, baseData.settings.currencySymbol)],
          quickActions: buildQuickActions([
            {
              label: "Ver producto",
              href: `/producto/${encodeURIComponent(product.slug)}`,
              accent: true,
            },
            { label: "Buscar más", href: `/?q=${encodeURIComponent(resultQuery)}` },
          ]),
          suggestedPrompts: [
            "¿Y el precio mayorista?",
            "¿Tienes algo parecido?",
            "¿Cómo lo compro?",
          ],
        };
      }

      if (visibleProducts.length > 1) {
        const closestProduct = visibleProducts[0];
        const closestPrice = formatCurrency(
          getEffectivePrice(closestProduct, quantity),
          baseData.settings.currencySymbol,
        );

        const requestedBrand = requestedBrandLabel(resultQuery, sortedProducts);
        const shouldOfferFullCatalog = !budget && !quantity && sortedProducts.length > visibleProducts.length;
        const visualCountText = !budget && !quantity
          ? wantsNextOptions
            ? `Aquí van ${visibleProducts.length} más. ¿Quieres ver el siguiente lote?`
            : shouldOfferFullCatalog
              ? `Tenemos ${sortedProducts.length} productos${requestedBrand ? ` ${requestedBrand}` : ""} en stock. Te comparto ${visibleProducts.length} opciones referenciales. ¿Deseas ver el catálogo completo?`
              : `Estas son las ${visibleProducts.length} opciones disponibles.`
          : null;
        return {
          text: `${visualCountText ?? (broadenedFocus
            ? `${inferenceLead}Sí, tenemos ${getProductFocusLabel(productFocus!)} disponibles.`
            : quantity
            ? `${inferenceLead}La mejor opción para ${quantity} unidades es ${closestProduct.name} a ${closestPrice} c/u. ${closestProduct.wholesalePrice !== null && quantity >= closestProduct.wholesaleMinQty ? "Ya aplica precio mayorista." : "También te dejo alternativas."}`
            : budget
              ? `${inferenceLead}La mejor opción es ${closestProduct.name} a ${closestPrice}: es la más cercana a ${formatCurrency(budget, baseData.settings.currencySymbol)}. También puedes considerar estas alternativas.`
              : `${inferenceLead}La mejor opción es ${closestProduct.name}. También puedes considerar estas alternativas con stock.`)}${deliveryAdvisorNote}`,
          // Showing a shortlist is not a customer selection.
          contextProductCode: null,
          contextCategorySlug: closestProduct.categoryId
            ? baseData.categories.find((category) => category.id === closestProduct.categoryId)?.slug ?? null
            : null,
          products: recommendedProducts.map((product) =>
            mapAssistantProduct(product, baseData.settings.currencySymbol),
          ),
          channelActions: buildRecommendationChannelActions(
            baseData.settings,
            resultQuery,
            sortedProducts.length > visibleProducts.length,
          ),
          quickActions: buildQuickActions([
            {
              label: "Ver resultados",
              href: `/?q=${encodeURIComponent(resultQuery)}`,
              accent: true,
            },
            { label: "Ver ofertas", href: "/?featured=1" },
          ]),
          suggestedPrompts: [
            "Muéstrame algo más barato",
            "Quiero 12 unidades",
            "Busca por nombre exacto",
          ],
        };
      }
    }

    return unavailableReply();
  };
}

const realRepository = createRealRepository();
const answerWithRealRepository = createShopAssistantService(realRepository);

export async function answerShopAssistant(input: {
  message: string;
  browsingCatalog?: boolean;
  productContextCode?: string | null;
  contextCategorySlug?: string | null;
  recentMessages?: Array<{ role: "assistant" | "user"; text: string }>;
  shownProductCodes?: string[];
  maxProductCards?: number;
}): Promise<ShopAssistantReply> {
  const reply = await answerWithRealRepository(input);
  if (reply.text.trim() || reply.products?.length || input.productContextCode) return reply;
  const interpreted = await interpretProductQuery(input.message);
  if (!interpreted || interpreted === productQueryTerms(input.message).join(" ")) return reply;
  // A model-generated synonym must be confirmed by the customer. It never
  // directly supplies cards, prices, payment prompts, or catalog links.
  const candidates = (await realRepository.searchVisibleProducts(interpreted)).slice(0, 2);
  if (!candidates.length) return reply;
  const searchClarification = candidates.map(({ code, name }) => ({ code, name }));
  return {
    text: `¿Te refieres a ${searchClarification.map(product => `${product.name} (${product.code})`).join(" o a ")}? Confírmame cuál para consultar su precio y disponibilidad.`,
    searchClarification,
    meta: { intent: "product_clarification", usedOllama: true },
  };
}
