import { z } from "zod";
import { orderUnitPrice } from "./web-order";

export const maxAdvisorQuoteLines = 80;
export const advisorQuoteItem = z.object({
  code: z.string().trim().min(1).max(64),
  mode: z.enum(["unit", "box"]),
  quantity: z.number().int().positive().max(2147483647),
}).strict();
export type AdvisorQuoteItem = z.infer<typeof advisorQuoteItem>;
export const advisorQuoteItems = z.array(advisorQuoteItem).min(1).max(500)
  .refine(items => new Set(items.map(advisorQuoteItemKey)).size === items.length);
export const advisorQuoteDraft = z.object({
  version: z.uuid(),
  items: advisorQuoteItems,
});

export function advisorQuoteItemKey(item: Pick<AdvisorQuoteItem, "code" | "mode">) {
  return item.code + ":" + item.mode;
}

export type AdvisorQuoteProduct = {
  code: string;
  name: string;
  stockUnits: number;
  unitPrice: number;
  wholesalePrice: number | null;
  wholesaleMinQty: number;
  boxPrice: number | null;
  unitsPerBox: number | null;
};

export function advisorQuotePrice(item: AdvisorQuoteItem, product?: AdvisorQuoteProduct) {
  if (!product || (item.mode === "box" && !product.unitsPerBox)) return 0;
  return Math.round(orderUnitPrice({ ...product, ...item }) * 100);
}

export type AdvisorQuoteEditorData = {
  number: string;
  version: string | null;
  items: AdvisorQuoteItem[];
  products: AdvisorQuoteProduct[];
  document?: { id: string; number: string; total: number; sent: boolean };
  generationStatus?: string;
};
