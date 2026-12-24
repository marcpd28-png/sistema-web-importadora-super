import { singleField } from "./astra-attribute-search";
import { words } from "./astra-policy";
import { verifiedDetails } from "./astra-question";
import type { ShopAssistantProductCard } from "./shop-assistant-types";

// A short question about a selected item is not a request for another SKU.
// Match the entire turn, so "quiero una pantalla para proyector" still starts a search.
export function followUpField(query: string) {
  const q = query.replace(/^(?:y |ese modelo |este modelo |el producto )+/, "");
  if (/^(?:hace (?:mucho )?(?:ruido|bulla)|es (?:muy )?ruidos[oa]|que tan ruidos[oa] es|cuanto ruido hace|es silencios[oa])$/.test(q))
    return {label:"el nivel de ruido",match:/^(?:nivel de ruido|ruido|nivel sonoro|funcionamiento silencioso|motor silencioso|silencios[oa])\b/};
  if (/^(?:(?:de )?(?:cuanto|cuantas pulgadas|que tamano) (?:es|tiene|mide) (?:la |su )?pantalla|(?:cuanto mide|como es) (?:la |su )?pantalla|tamano de (?:la )?pantalla)$/.test(q))
    return {label:"el tamaño de pantalla",match:/^(?:pantalla|tamano de pantalla|diagonal de pantalla)(?: de)?(?: \d|$)/};
  if (q !== "memoria" && /^(?:(?:de )?(?:cuant[ao]|que)(?: de)? |de cuantos (?:gb|gigas) (?:de )?)?(?:memoria ram|ram|memoria|memoria interna|almacenamiento(?: interno)?)(?: tiene| trae| es)?$/.test(q))
    return /\bram\b/.test(q) ? {label:"la memoria RAM",match:/^(?:memoria )?ram\b/} :
      /\b(?:interna|almacenamiento)\b/.test(q) ? {label:"el almacenamiento",match:/^(?:almacenamiento|memoria interna)\b/} :
      {label:"la memoria",match:/^(?:ram|memoria(?: ram| interna)?|almacenamiento(?: interno)?)$/};
  if (/^(?:cuanto (?:tiempo )?(?:le )?dura (?:la |su )?(?:bateria|carga)|cuantas horas (?:dura|funciona)(?: (?:la |su )?bateria)?|que autonomia tiene)$/.test(q))
    return {label:"cuántas horas dura la batería",match:/^(?:autonomia(?: maxima)?|duracion de (?:la )?bateria|tiempo de (?:uso|reproduccion))$/,duration:true};
}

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

// A short, affirmative feature question must match a whole phrase in one
// published line. Do not infer accessories, quantities, negatives or availability.
export function photoQuestion(q: string) {
  // Resolve only short questions about the current model. Keep the entire
  // published line, including any qualification on the printed feature.
  const variants: Record<string, string> = {
    "se puede recargar": "recargable",
    "es de carga rapida": "carga rapida",
    "se puede ajustar la altura": "altura ajustable",
    "es ajustable en altura": "altura ajustable",
    "se puede plegar": "plegable",
    "se conecta por bluetooth": "bluetooth",
  };
  const key = q.replace(/^y /, "");
  if (Object.hasOwn(variants, key)) return { phrase: variants[key], code: undefined };
  const count = /^cuant[ao]s (aspas|niveles de velocidad|niveles de brillo|modos de luz|modos de iluminacion|puertos usb|compartimentos) tiene$/.exec(key);
  if (count) return { phrase: count[1], code: undefined, quantity: true };
  const ask =
    /^(?:y )?(?:(?:el )?([a-z]{1,6}\d{1,7}[a-z]?) )?(?:tiene|es|cuenta con|se puede|permite|soporta|tiene la funcion de) (?:un |una |el |la )?([a-z ]{4,56}?)(?: (?:el |del )([a-z]{1,6}\d{1,7}[a-z]?))?$/.exec(
      q,
    );
  if (
    !ask ||
    (ask[1] && ask[3]) ||
    /\b(?:o|y|mas|menos|sin|no|otro|otra|solo|incluye|viene|trae|precio|pedido|hay|venta|unidad|stock|comprar|pago|envio|disponible|garantia|accesorios|repuesto|regalo|gratis|contra|aparte)\b/.test(
      ask[2],
    )
  )
    return;
  return { phrase: ask[2], code: ask[1] || ask[3] };
}

// Only use published fields found identically in the technical sheet.
// Do not infer included accessories from individual features.
export function productSpecs(card: ShopAssistantProductCard, match?: RegExp, phrase?: string, all = false, quantity = false) {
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
    if (!/^[\p{L}\d ()/.,%+°-]{2,50}$/u.test(name) || !/^[\p{L}\d ().,:+%°×/"-]{1,100}$/u.test(value))
      continue;
    if (
      !safe.has(name + " · " + value) ||
      singleField(card.technicalSpecs, name.trim().toLowerCase()) !== value.trim().toLowerCase()
    )
      continue;
    if (/\b(?:no incluye|segun lote|confirmar|pendiente|verificar|por confirmar)\b/.test(words(value)))
      continue;
    const field = words(name),
      description = words(value);
    const photo = /^caracteristica \d+$/.test(field);
    if (quantity) {
      const count = /^(?:[1-9][0-9]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) /.exec(description);
      if (!count || !phrase || !(description + " ").startsWith(count[0] + phrase + " ")) continue;
    }
    if (match && !match.test(field) && !(photo && match.test(words(value.split(":")[0])))) continue;
    if (
      phrase &&
      (!photo ||
        !(" " + description + " ").includes(" " + phrase + " ") ||
        /\b(?:sin|no|solo|excepto|requiere|opcional|aparte|necesita|incluye|adicional)\b/.test(description))
    )
      continue;
    const fact =
      photo || description.startsWith(field + " ") || description === field ? value : name + " " + value;
    const priority =
      /^(?:potencia|flujo luminoso|temperatura de color|diametro|velocidades?|resolucion|capacidad|version bluetooth|frecuencia inalambrica|autonomia|juegos preinstalados)\b/.test(
        field,
      )
        ? 2
        : /^(?:montaje|diseno|identificacion de video)\b/.test(field)
          ? 0
          : 1;
    if (!facts.some((line) => words(line.text) === words(fact))) facts.push({ text: fact.replace(/\.+$/, ""), priority });
  }
  if (!facts.length || (phrase && facts.length !== 1)) return;
  if (all) return facts.map((line) => line.text).join("\n");
  return facts
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 4)
    .map((line) => line.text)
    .join(" · ");
}
