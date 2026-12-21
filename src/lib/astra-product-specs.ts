import { singleField } from "./astra-attribute-search";
import { words } from "./astra-policy";
import { verifiedDetails } from "./astra-question";
import type { ShopAssistantProductCard } from "./shop-assistant-types";

// Only use published fields found identically in the technical sheet.
// Do not infer included accessories from individual features.
export function productSpecs(card: ShopAssistantProductCard) {
  if (!card.specsPublished || !card.technicalSpecs) return;
  const safe = new Set(verifiedDetails(card));
  const facts: string[] = [];
  for (const { name, value } of card.specifications ?? []) {
    if (
      /^(?:incluye|accesorios|marca|modelo|tipo de producto|contenido|presentacion|precio|garantia|stock|codigo|origen|envio|recomendacion|fuente)\b/.test(
        words(name),
      )
    )
      continue;
    if (!/^[\p{L}\d ()/.,%+°-]{2,50}$/u.test(name) || !/^[\p{L}\d ().,:+%°×/-]{1,84}$/u.test(value)) continue;
    if (
      !safe.has(name + " · " + value) ||
      singleField(card.technicalSpecs, name.trim().toLowerCase()) !== value.trim().toLowerCase()
    )
      continue;
    if (/\b(?:no incluye|segun lote|confirmar|pendiente|verificar|por confirmar)\b/.test(words(value)))
      continue;
    const fact = name + " " + value;
    if (!facts.some((line) => words(line) === words(fact))) facts.push(fact);
  }
  if (!facts.length) return;
  return facts.slice(0, 4).join(" · ");
}
