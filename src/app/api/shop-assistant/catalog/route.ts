import { prisma } from "@/lib/prisma";
import { getPreferredProductImageUrl } from "@/lib/product-media";
import { getPublicProductName } from "@/lib/product-name";
import { buildSellableProductWhere } from "@/lib/store-shared";
import { getReviewedCategoryName } from "@/lib/storefront-taxonomy";
import type { WebProduct } from "@/lib/web-catalog";
import { catalogFanTypes } from "@/lib/astra-attribute-search";

export const dynamic = "force-dynamic";

// One compact index for category navigation and local search. Full records
// and current availability are requested only for the final selection.
export async function GET() {
  const rows = await prisma.product.findMany({
    where: buildSellableProductWhere(),
    select: {
      id: true, code: true, name: true, category: true, categoryRef: { select: { name: true } },
      imageUrl: true, localImageUrl: true, unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
      stockUnits: true, technicalSpecs: true, media: {
        where: { type: "IMAGE" }, select: { url: true }, orderBy: { sortOrder: "asc" },
      },
    },
    orderBy: [{ isFeatured: "desc" }, { stockUnits: "desc" }, { code: "asc" }],
  });
  const products: WebProduct[] = rows.map(row => ({
    id: row.id, code: row.code, name: getPublicProductName(row.name),
    fanTypes: catalogFanTypes(row.name, row.technicalSpecs),
    category: getReviewedCategoryName(row) || row.categoryRef?.name.trim() || row.category?.trim() || "Otros productos",
    image: getPreferredProductImageUrl(row), stock: row.stockUnits, price: Number(row.unitPrice),
    wholesale: row.wholesalePrice === null ? null : Number(row.wholesalePrice), min: row.wholesaleMinQty,
  }));
  return Response.json({ products }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=60" } });
}
