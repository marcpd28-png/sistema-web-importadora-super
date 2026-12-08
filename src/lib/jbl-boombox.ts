import { normalizeProductQuery } from "./catalog-query";

function requestedGeneration(text: string) {
  return /^(?:(?:tienes?|tienen|hay|busco|precio(?: del?)?|cuanto cuesta) )?(?:el |un )?(?:parlante )?jbl (?:parlante )?(?:bombo|bombox|boom ?box) ?([1-9]\d?)(?: (?:precio|en stock|disponible))?(?: por favor)?$/.exec(text)?.[1];
}

export function requestedBoomboxGeneration(message: string, history: { role: string; text: string }[] = []) {
  const text = normalizeProductQuery(message);
  if (text !== "parlante jbl" && text !== "jbl parlante") return requestedGeneration(text);
  const previous = history.findLast(turn => turn.role === "user" && normalizeProductQuery(turn.text) !== text);
  return previous && requestedGeneration(normalizeProductQuery(previous.text));
}

export function isJblBoomboxVariant(product: { name: string; brand: string | null }, generation: string) {
  const title = normalizeProductQuery(product.name);
  const brand = normalizeProductQuery(product.brand ?? "");
  if (brand ? brand !== "jbl" : !/\bjbl\b/.test(title)) return false;
  if (/\b(?:para|compatibles?|tipo|replicas?|imitacion|fundas?|estuches?|protectores?|protector|soportes?|cables?|cargadores?|cargador|correas?|baterias?|repuestos?|accesorios?)\b/.test(title)) return false;
  return /\bboom ?box ?(\d+)\b/.exec(title)?.[1] === generation;
}
