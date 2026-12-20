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
  const groups = new Map<string, WebProduct[]>();
  for (const product of products) {
    const group = groups.get(product.category);
    if (group) group.push(product);
    else groups.set(product.category, [product]);
  }
  return Array.from(groups, ([name, items]) => ({ name, items }))
    .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, "es"));
}
