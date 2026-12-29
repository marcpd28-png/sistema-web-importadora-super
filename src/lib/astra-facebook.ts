import { words } from "./astra-policy";
import { customerSpelling } from "./astra-spelling";
import { matchPublication, publicationId } from "./astra-publication";
import { offerQuantity, requestedQuantity } from "./astra-requests";
import { getUnitTier, type PriceableProduct } from "./pricing";
import { facebookQuickReplies } from "./facebook-suggestion";

export type PublicProduct = PriceableProduct & { stockUnits: number; synced: number };
export type Decision = { reply: string; reason: string };
export const hold = (reason: string): Decision => ({ reply: "", reason });
const suggest = (reply: string): Decision => ({ reply, reason: "" });
export const maxAge = 10 * 60_000;

// Resolve only the page's own post, never a SKU or link supplied by a commenter.
export function facebookProduct(post: { text: string; url: string | null }, refs: Parameters<typeof matchPublication>[0]) {
  const id = post.url && publicationId(post.url);
  const related = id ? refs.filter(r => r.sourceUrl && publicationId(r.sourceUrl) === id) : [];
  const reviewed = id ? matchPublication(related, [id], "") : undefined;
  if (related.length && !reviewed) return;
  const tags = [...post.text.matchAll(/\b(?:c[oó]digo|cod\.?|sku)\s*[:#-]?\s*([a-z0-9][\w.-]*)/gi)];
  const codes = new Set(tags.map(m => m[1].toUpperCase()));
  if (reviewed) codes.add(reviewed.code.toUpperCase());
  const [code] = codes;
  if (codes.size !== 1 || !/^(?=.*\d)[A-Z0-9][A-Z0-9._-]{1,63}$/.test(code)) return;
  // Preserve terminal periods. BT454. and BT454 are distinct SKUs.
  const tokens = post.text.toUpperCase().match(/\b[A-Z][A-Z0-9_-]*\d[A-Z0-9._-]*/g) ?? [];
  if (tokens.some(token => token !== code) || /\b(?:combo|pack|modelos|surtido|kit)\b/.test(words(post.text))) return;
  return { code, productId: reviewed?.productId };
}

const money = (price: number) => "S/ " + price.toFixed(2);
export async function publicAnswer(raw: string, lookup: () => Promise<PublicProduct | null>, now: number): Promise<Decision> {
  // Exhaustive allowlist: no free-form customer text, names, links or AI output in public.
  if (!raw.trim() || raw.length > 130 || /[@<>:/\\$#]|\d[.,]\d|\d{4}|(?:\d\D*){5}/.test(raw))
    return hold("Contenido sensible o consulta no reconocida.");
  const q = words(customerSpelling(raw)).replace(/^(?:hola|buen[oa]s? (?:dias|tardes|noches)) /, "")
    .replace(/ (?:por favor|porfa|gracias)$/, "");
  if (/^(?:hacen |hay |tienen )?(?:envios?|delivery)(?: a (?:provincias?|lima|todo el peru))?$/.test(q))
    return suggest(facebookQuickReplies.Envíos);
  const quantity = offerQuantity(q) ?? requestedQuantity(q);
  const pricing = /^(?:(?:que |el |su )?precios?|cuanto (?:esta|cuesta|vale|sale)|a como|costo|informacion|info|me interesa|por mayor|mayorista)(?: (?:al |por )?(?:mayor|menor|mayorista|unidad))?$/.test(q);
  const stock = /^(?:(?:hay|tienen|tienes|queda|esta|aun hay|todavia hay) )?(?:stock|disponibles?|disponibilidad|unidades)$/.test(q);
  const countOnly = quantity && /^(?:(?:precio|cuanto cuesta|cuanto cuestan|quisiera|quiero|necesito|por)(?: por| para)? )?(?:[1-9]\d{0,2}|un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce)(?: (?:unidad|unidades|und|unds|piezas))?$/.test(q);
  if (!pricing && !stock && !countOnly) return hold("Requiere revisión de un asesor.");
  const item = await lookup();
  if (!item) return hold("La publicación no identifica un único producto apto para venta.");
  const age = now - item.synced;
  if (!Number.isFinite(age) || age < 0 || age > 24 * 3600_000 || !Number.isInteger(item.stockUnits) || item.stockUnits < 0)
    return hold("Stock o sincronización sin confirmar.");
  if (!item.stockUnits) return suggest("¡Hola! Este modelo está agotado por ahora. ¿Te gustaría conocer otras opciones?");
  if (quantity && quantity > item.stockUnits) return hold("Stock insuficiente para esa cantidad.");
  if (stock) return suggest("¡Hola! Este modelo está disponible. ¿Cuántas unidades necesitas?");
  const min = item.wholesaleMinQty;
  const unit = item.unitPrice, bulk = item.wholesalePrice;
  if (!Number.isFinite(unit) || unit <= 1 || (bulk != null && (!Number.isFinite(bulk) || bulk < 0 || bulk > unit)))
    return hold("Precio pendiente de verificación.");
  const tier = !!bulk && bulk < unit;
  if (tier && (!Number.isInteger(min) || min < 3 || bulk <= 1)) return hold("Revisar tarifa mayorista.");
  if (quantity) {
    const price = getUnitTier(item, quantity).unitPrice;
    const total = Math.round(price * 100) * quantity / 100;
    return suggest("¡Hola! Por " + quantity + (quantity === 1 ? " unidad" : " unidades del mismo modelo") +
      " serían " + money(total) + (quantity === 1 ? "." : " (" + money(price) + " c/u)."));
  }
  const wholesale = tier && item.stockUnits >= min
    ? " Desde " + min + " unidades del mismo modelo, " + money(bulk) + " c/u." : "";
  return suggest("¡Hola! El precio actual es " + money(unit) + " por unidad." + wholesale + " ¿Cuántas necesitas?");
}
