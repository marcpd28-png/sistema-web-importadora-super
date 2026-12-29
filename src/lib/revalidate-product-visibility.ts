import { revalidatePath, revalidateTag } from "next/cache";

export function revalidateProductVisibility() {
  for (const tag of ["products", "categories", "brands", "admin-product-stats", "admin-dashboard"]) {
    revalidateTag(tag, { expire: 0 });
  }
  revalidatePath("/");
  revalidatePath("/producto/[slug]", "page");
  revalidatePath("/p/[slug]", "page");
  revalidatePath("/sitemap.xml");
  revalidatePath("/admin/products");
  revalidatePath("/asesor/catalogo");
}
