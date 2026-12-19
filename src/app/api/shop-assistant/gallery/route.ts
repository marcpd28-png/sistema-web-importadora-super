import { prisma } from "@/lib/prisma";
import { buildSellableProductWhere } from "@/lib/store-shared";
import { productGalleryItems } from "@/lib/web-product-gallery";

// Only fetch the exact product opened in chat. No customer or chat identifier needed.
export async function GET(request: Request) {
  const code = new URL(request.url).searchParams.get("code");
  if (!code?.trim() || code.length > 64 || /[\r\n\0]/.test(code)) {
    return Response.json({ items: [] }, { status: 400 });
  }
  const product = await prisma.product.findFirst({
    where: { AND: [buildSellableProductWhere(), { code }] },
    select: {
      localImageUrl: true, imageUrl: true,
      media: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { type: true, url: true } },
      digitalProfile: { select: { status: true } },
      variants: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { imageUrl: true } },
      videos: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { provider: true, videoId: true } },
    },
  });
  if (!product) return Response.json({ items: [] }, { status: 404 });
  return Response.json({ items: await productGalleryItems(product) }, {
    headers: { "Cache-Control": "public, max-age=30, s-maxage=60" },
  });
}
