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
import { catalogFilter } from "@/lib/astra-catalog-search";

export async function GET(request: Request) {
  const preview = new URL(request.url).searchParams.get("preview");
  if (preview !== null) {
    if (!preview || preview.length > 60 || catalogFilter(preview) !== preview)
      return Response.json({ photos: [] }, { status: 400 });
    const { webCategoryPhotos } = await import("@/lib/astra-sales-photos");
    return Response.json({ photos: await webCategoryPhotos(preview) },
      { headers: { "Cache-Control": "public, max-age=30, s-maxage=60" } });
  }
  const rows = await prisma.product.findMany({
    where: buildSellableProductWhere(),
    select: {
      id: true, code: true, name: true, brand: true, category: true, categoryRef: { select: { name: true } },
      imageUrl: true, localImageUrl: true, unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
      stockUnits: true, technicalSpecs: true, media: {
        where: { type: "IMAGE" }, select: { url: true }, orderBy: { sortOrder: "asc" },
      },
    },
    orderBy: [{ isFeatured: "desc" }, { stockUnits: "desc" }, { code: "asc" }],
  });
  const products: WebProduct[] = rows.map(row => ({
    id: row.id, code: row.code, name: getPublicProductName(row.name), brand: row.brand,
    fanTypes: catalogFanTypes(row.name, row.technicalSpecs),
    category: getReviewedCategoryName(row) || row.categoryRef?.name.trim() || row.category?.trim() || "Otros productos",
    image: getPreferredProductImageUrl(row), stock: row.stockUnits, price: Number(row.unitPrice),
    wholesale: row.wholesalePrice === null ? null : Number(row.wholesalePrice), min: row.wholesaleMinQty,
  }));
  return Response.json({ products }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=60" } });
}
