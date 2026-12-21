import { singleField } from "./astra-attribute-search";
import { words } from "./astra-policy";
import { verifiedDetails } from "./astra-question";
import type { ShopAssistantProductCard } from "./shop-assistant-types";

// Exact follow-ups, with a single optional product code. Do not infer a
// different reference from a power rating, a quantity or a price.
export function specificFeature(q: string) {
  const ask =
    /^(?:y |de |que |cual es |cuantas? |cuantos? |la |el |su )*(lumenes|flujo luminoso|temperatura de color|watts?|vatios?|potencia|velocidades|diametro|version de bluetooth|bluetooth|capacidad de bateria|mah|tipo de rosca|rosca|tipo de carga|tiempo de carga|cuanto dura la bateria|autonomia|material|resolucion|peso|dimensiones|medidas)(?: tiene| trae| da| es| consume| usa)?(?: (?:del |de |el )?([a-z]{1,6}\d{1,7}[a-z]?))?$/.exec(
      q,
    );
  if (!ask) return;
  const fields: Record<string, RegExp> = {
    lumenes: /^flujo luminoso$/,
    watts: /^potencia\b/,
    watt: /^potencia\b/,
    vatios: /^potencia\b/,
    vatio: /^potencia\b/,
    potencia: /^potencia\b/,
    velocidades: /^velocidad(?:es)?$/,
    diametro: /^diametro\b/,
    bluetooth: /^(?:version )?(?:de )?bluetooth$/,
    mah: /^capacidad de bateria$/,
    rosca: /^(?:tipo de )?rosca$/,
    autonomia: /^autonomia\b/,
    medidas: /^(?:dimensiones|medidas)\b$/,
    dimensiones: /^(?:dimensiones|medidas)\b$/,
  };
  fields["version de bluetooth"] = fields.bluetooth;
  fields["cuanto dura la bateria"] = fields.autonomia;
  fields["tipo de rosca"] = fields.rosca;
  fields["tipo de carga"] = /^(?:puerto de carga|tipo de carga|metodo de carga)$/;
  return { code: ask[2], match: fields[ask[1]] ?? new RegExp("^" + ask[1] + "$") };
}

// Only use published fields found identically in the technical sheet.
// Do not infer included accessories from individual features.
export function productSpecs(card: ShopAssistantProductCard, match?: RegExp) {
  if (!card.specsPublished || !card.technicalSpecs) return;
  const safe = new Set(verifiedDetails(card));
  const facts: { text: string; priority: number }[] = [];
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
    const field = words(name),
      description = words(value);
    if (match && !match.test(field)) continue;
    const fact = description.startsWith(field + " ") || description === field ? value : name + " " + value;
    const priority =
      /^(?:potencia|flujo luminoso|temperatura de color|diametro|velocidades?|resolucion|capacidad|version bluetooth|frecuencia inalambrica|autonomia|juegos preinstalados)\b/.test(
        field,
      )
        ? 2
        : /^(?:montaje|diseno|identificacion de video)\b/.test(field)
          ? 0
          : 1;
    if (!facts.some((line) => words(line.text) === words(fact))) facts.push({ text: fact, priority });
  }
  if (!facts.length) return;
  return facts
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 4)
    .map((line) => line.text)
    .join(" · ");
}
