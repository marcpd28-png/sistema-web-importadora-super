import { webPreviewSize } from "./astra-catalog-search";
import { catalogPhotoCode } from "./telegram-product-image";

// Only ASTRA catalog attachments belong to a preview. Keep separate answers
// independent, even when they contain the same products or the prompt expired.
export function galleryGroups(messages: readonly {
  id:string; agent?:boolean; catalogPhoto?:string; text:string;
}[]) {
  const groups=new Map<string,Map<string,string>>();
  const hidden=new Set<string>();
  for(const m of messages){
    if(!m.agent || !m.catalogPhoto)continue;
    const parent=/^(astra-(?:web-)?[a-f0-9]{64})-photo-\d+$/.exec(m.id)?.[1];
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

// Resolve the department only from current public inventory, never from a
// customer's free-form message or from a model-generated URL.
export function photoCategoryKeys(products:readonly {code:string;category?:string|null}[],codes:readonly string[]) {
  const selected=new Set(codes);
  return [...new Set(products.filter(p=>selected.has(p.code))
    .map(p=>catalogKey(p.category?.trim()||"Otros productos")).filter(Boolean))];
}

export type WebProduct = {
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
