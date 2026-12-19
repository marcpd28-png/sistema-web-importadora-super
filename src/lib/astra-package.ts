import { formatCurrency } from "./utils";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

type Tier = {
  unitPrice: unknown;
  wholesalePrice?: unknown;
  wholesaleMinQty?: number;
  unitsPerBox?: number | null;
  boxPrice?: unknown;
};
export function validPackage(r: Tier) {
  const count = r.unitsPerBox,
    price = Number(r.boxPrice),
    unit = Number(r.unitPrice),
    wholesale = Number(r.wholesalePrice);
  if (!count || count < 2 || !Number.isSafeInteger(count) || !Number.isFinite(price) || price <= 0 || !(unit > 0))
    return;
  const normal = wholesale > 0 && wholesale < unit && count >= (r.wholesaleMinQty ?? Infinity) ? wholesale : unit;
  // Some ERP references store a unit figure in the box field. Never infer a
  // bulk discount from those or override a more favorable regular tier.
  if (price < normal || price >= normal * count) return;
  return { count, cents: Math.round(price * 100) };
}

export function packageTerms(card: Card, quantity?: number) {
  const tier = validPackage({
    ...card,
    unitPrice: card.unitPriceValue,
    wholesalePrice: card.wholesalePriceValue,
    boxPrice: card.boxPriceValue,
  });
  if (!tier || card.stockUnits < tier.count) return "";
  const symbol = card.unitPrice.replace(/[\d.,]+$/, "").trim();
  const boxes = quantity && quantity <= card.stockUnits && quantity % tier.count === 0 ? quantity / tier.count : 1;
  const total = formatCurrency((tier.cents * boxes) / 100, symbol);
  return boxes === 1
    ? " Por caja completa de " + tier.count + " unidades, " + total + " en total."
    : " Por " + boxes + " cajas completas de " + tier.count + " unidades, " + total + " en total.";
}
