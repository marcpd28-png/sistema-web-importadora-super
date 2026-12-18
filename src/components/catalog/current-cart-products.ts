import type { CatalogProduct } from "@/lib/store-types";

// catalog-live accepts at most 100 codes in a request. Return all batches
// together so an interrupted refresh cannot discard the rest of a cart.
export async function currentCartProducts(codes: string[]) {
  const products: CatalogProduct[] = [];
  let version = "";
  for (let offset = 0; offset < codes.length; offset += 100) {
    const response = await fetch("/api/catalog-live", {
      method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codes: codes.slice(offset, offset + 100) }),
    });
    if (!response.ok) throw new Error("catalog");
    const result: { products: CatalogProduct[]; version: string } = await response.json();
    products.push(...result.products);
    version = result.version;
  }
  return { products, version };
}
