export type ShopAssistantQuickAction = {
  label: string;
  href: string;
  accent?: boolean;
};

export type ShopAssistantProductCard = {
  id: string;
  slug: string;
  code: string;
  name: string;
  description?: string | null;
  brand: string | null;
  category: string | null;
  imageUrl: string | null;
  /** Original public image used for channels such as WhatsApp. The storefront
   * can keep using its optimized local WebP, which some providers reject. */
  outboundImageUrl?: string | null;
  imageAlt: string | null;
  technicalSpecs?: string | null;
  unitPrice: string;
  unitPriceValue: number;
  wholesalePrice: string | null;
  wholesalePriceValue: number | null;
  wholesaleMinQty: number;
  recommendedQuantity?: number;
  recommendationReason?: string;
  unitsPerBox: number | null;
  availabilityLabel: string;
  stockUnits: number;
};

export type ShopAssistantReply = {
  text: string;
  /** Visual category preview: rendered as images without product copy. */
  imageGallery?: Array<Pick<ShopAssistantProductCard, "id" | "imageUrl" | "outboundImageUrl" | "imageAlt">>;
  searchClarification?: Array<{ code: string; name: string }>;
  contextProductCode?: string | null;
  contextCategorySlug?: string | null;
  products?: ShopAssistantProductCard[];
  quickActions?: ShopAssistantQuickAction[];
  suggestedPrompts?: string[];
  meta?: {
    intent?: string | null;
    usedOllama?: boolean;
    ollamaModel?: string | null;
    ollamaLatencyMs?: number | null;
    error?: string | null;
  };
};

export type ShopAssistantContext = {
  sessionId?: string | null;
  lastCategory?: string | null;
  lastProductId?: string | null;
  lastProductCode?: string | null;
  lastIntent?: string | null;
  budget?: number | null;
};

export type ShopAssistantRequest = {
  message: string;
  productContextCode?: string | null;
  contextCategorySlug?: string | null;
  context?: ShopAssistantContext;
  recentMessages?: Array<{
    role: "assistant" | "user";
    text: string;
  }>;
};
