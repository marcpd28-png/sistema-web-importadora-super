import { webPreviewSize } from "./astra-catalog-search";
import { catalogPhotoCode } from "./telegram-product-image";

const galleryPhotoId = /^(astra-(?:web-)?[a-f0-9]{64})-photo-\d+$/;

// Only ASTRA catalog attachments belong to a preview. Keep separate answers
// independent, even when they contain the same products or the prompt expired.
export function galleryGroups(messages: readonly {
  id:string; agent?:boolean; catalogPhoto?:string; text:string;
}[]) {
  const groups=new Map<string,Map<string,string>>();
  const hidden=new Set<string>();
  for(const m of messages){
    if(!m.agent || !m.catalogPhoto)continue;
    const parent=galleryPhotoId.exec(m.id)?.[1];
    const code=catalogPhotoCode(m.catalogPhoto);
    if(!parent || !code || (m.text.trim() && code!==m.text.trim()))continue;
    const group=groups.get(parent)??new Map<string,string>();
    if(group.has(code) || group.size>=webPreviewSize){
      hidden.add(m.id);
      continue;
    }
    group.set(code,m.id);
    groups.set(parent,group);
  }
  return {groups,hidden};
}

export function webCatalogInboxMessages<T extends {
  id: string; content: string; senderType: string; direction: string;
  messageType: string; mediaUrl: string | null; metadata: unknown;
}>(rows: T[]) {
  const display = webCatalogMessages(rows.map(row => {
    const bot = row.direction === "OUTBOUND" && row.senderType === "BOT" && row.id.startsWith("astra-");
    const metadata = bot ? row.metadata as { photoOnly?: boolean; proposal?: unknown } | null : null;
    return {
      id: row.id, text: row.content, agent: bot,
      catalogPhoto: bot && row.messageType === "IMAGE" && galleryPhotoId.test(row.id) ? row.mediaUrl ?? undefined : undefined,
      photoOnly: typeof metadata?.photoOnly === "boolean" ? metadata.photoOnly : undefined,
      proposal: metadata?.proposal,
    };
  }));
  return rows.flatMap((row, index) => {
    const { text } = display[index];
    if (text === row.content) return [row];
    return row.messageType === "TEXT" && !text ? [] : [{ ...row, content: text }];
  });
}

// Hide redundant gallery captions while preserving instructions and older
// availability notices that were stored with the photo-only flag.
export function webCatalogMessages<T extends {
  id: string; text: string; catalogPhoto?: string; agent?: boolean; proposal?: unknown; photoOnly?: boolean;
}>(messages: T[]): T[] {
  const { groups } = galleryGroups(messages);
  return messages.map(message => {
    if (!message.proposal && (message.photoOnly ?? groups.has(message.id))) {
      const notice = /^(?:No tengo (?:stock|disponibilidad) confirmad[oa] de [^.!?\r\n]{1,80}|[^.!?\r\n]{1,80} est[áa] agotad[oa])\.(?: Estas son alternativas de compañía\.)?/i.exec(message.text)?.[0];
      return notice ? { ...message, photoOnly: false, text: notice } : { ...message, text: "" };
    }
    if (message.id.startsWith("astra-") && message.catalogPhoto && catalogPhotoCode(message.catalogPhoto) === message.text) {
      return { ...message, text: "" };
    }
    return message;
  });
}

// Resolve the department only from current public inventory, never from a
// customer's free-form message or from a model-generated URL.
export function photoCategoryKeys(products:readonly {code:string;category?:string|null}[],codes:readonly string[]) {
  const selected=new Set(codes);
  return [...new Set(products.filter(p=>selected.has(p.code))
    .map(p=>catalogKey(p.category?.trim()||"Otros productos")).filter(Boolean))];
}

export type WebProduct = {
  brand?: string | null;
  fanTypes?: string[];
  id: string; code: string; name: string; category: string; image: string | null;
  stock: number; price: number; wholesale: number | null; min: number;
};

type CartLine = { code: string; mode: "unit" | "box"; quantity: number; unitsPerBox: number | null };
export function catalogLine(product: WebProduct, cart: CartLine[], amount: number) {
  let units = 0;
  let boxes = 0;
  for (const item of cart) {
    if (item.code !== product.code) continue;
    if (item.mode === "unit") units += item.quantity;
    else boxes += item.quantity * (item.unitsPerBox || 0);
  }
  const max = Math.max(0, product.stock - units - boxes);
  const quantity = Math.max(0, Math.min(max, Math.floor(amount)));
  const wholesale = product.wholesale !== null && quantity + units >= product.min;
  const price = wholesale ? product.wholesale ?? product.price : product.price;
  return { quantity, units, max, price, wholesale, subtotal: price * quantity };
}

export function catalogKey(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function groupWebProducts(products: WebProduct[]) {
  // The picker and the shared URL must distinguish exactly the same groups.
  const groups = new Map<string, { name: string; items: WebProduct[] }>();
  for (const product of products) {
    const name = product.category.trim() || "Otros productos";
    const key = catalogKey(name) || name;
    const group = groups.get(key);
    if (group) {
      group.items.push(product);
      if (group.name === group.name.toUpperCase() && name !== name.toUpperCase()) group.name = name;
    } else groups.set(key, { name, items: [product] });
  }
  return Array.from(groups.values())
    .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, "es"));
}

export function catalogScope(products: WebProduct[], shared: string[]) {
  const groups = groupWebProducts(products);
  if (!shared.length) return { groups, products };
  const keys = new Set(shared);
  const included = groups.filter(group => keys.has(catalogKey(group.name)));
  return { groups: included, products: included.flatMap(group => group.items) };
}

// A public gallery selection is a request for photos, never a quantity or an order.
// Resolve the exact codes against the live sellable inventory on the server.
const photoPrefix = "Muéstrame las fotos de ";
export function galleryRequest(codes: readonly string[]) {
  if (!codes.length || codes.length > webPreviewSize || new Set(codes.map(code => code.toUpperCase())).size !== codes.length ||
    codes.some(code => !/^[A-Za-z0-9(][A-Za-z0-9()_. /}-]{0,63}$/.test(code) ||
      !/[A-Za-z0-9]/.test(code) || code.trim() !== code || /\.\.|\/\/|[\n\r]/.test(code))) return;
  const text = photoPrefix + codes.join(", ");
  return text.length <= 160 ? text : undefined;
}

export function gallerySelection(text: string) {
  if (text.length > 160) return;
  const canonical = text.startsWith(photoPrefix) ? text.slice(photoPrefix.length).split(", ") : [];
  if (canonical.every(code => /\d/.test(code) && (!/\s/.test(code) ||
      (code === code.toUpperCase() && !/\s[YEO]\s/.test(code)))) && galleryRequest(canonical) === text) return canonical;
  const subject = /^[¿¡]?(?:(?:mu[eé]strame|env[íi]ame|m[aá]ndame|quiero ver)\s+)?(?:las\s+)?(?:fotos?|im[aá]genes?)\s+(?:de|del)\s+([^\r\n]+)$/i.exec(text)?.[1];
  if (!subject) return;
  const codes = subject.replace(/[!?]+$/, "").split(/\s*(?:,|\s+[ye]\s+)\s*/);
  if (codes.every(code => /^(?=[a-z0-9_.-]*\d)[a-z0-9][a-z0-9_.-]*$/i.test(code)) && galleryRequest(codes)) return codes;
}

// Only suppress the introduction when the rendered reply contains actual product
// images. Keep the original message in history for follow-up questions.
export function galleryIntro(raw: string, text: string, codes: string[]) {
  if (!codes.length || !raw.trim()) return false;
  if (text === "Fotos del catálogo" && galleryRequest(codes) === raw) return true;
  const normalize = (s:string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const request = normalize(raw);
  if (/\b(?:precio\w*|cuant\w*|cuesta\w*|compar\w*|diferenc\w*|especific\w*|incluye|caracteristic\w*|stock|disponibilidad|garantia|cotiza\w*|pedido|pago|envio\w*|descuento|reserva|asesor\w*|sin fotos)\b/.test(request)) return false;
  const body = normalize(text).replace(/https:\/\/tiendavirtualsuper\.com\/catalogo(?:\?buscar=[a-z0-9%+._-]+)?(?=\s|$)/g,"");
  if (/https?:|×|\b(?:confirm\w*|pedido\w*|pago\w*|pagar|abono|total|subtotal|deposito|reserva|reclamo|direccion|asesor\w*|comprobante|transfiere|monto|transferencia|envio\w*|agotad\w*|sin stock|no hay|no tengo|no queda\w*|no disponible\w*|no encontr\w*|devolucion|garantia|advertencia)\b/.test(body)) return false;
  const listed = codes.filter(code=>text.includes("("+code+")") || text.includes(code+" ·")).length;
  return (listed > 0 && /s\/|por unidad|cual (?:prefieres|te interesa)|opcion|catalogo/.test(body)) ||
    (codes.length >= 2 && /(?:^|\n)\s*(?:\d+[.)]|[-•])\s+[^\n]+s\//.test(body)) ||
    (/^(?:aqui (?:tienes|te muestro)|te (?:envio|muestro)|estos son|estas son|encontre)\b/.test(body) &&
     /\b(?:opciones|productos|modelos|fotos|imagenes|catalogo)\b/.test(body));
}
