import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  buildSellableProductWhere,
  buildProductSearchWhere,
  getProductSearchTokenGroups,
} from "@/lib/store-shared";
import { getPublicProductName } from "@/lib/product-name";
import { catalogPhotoUrls } from "@/lib/telegram-product-image";

export async function GET(request: Request) {
  if (!(await getMessageCenterSession()))
    return new Response(null, { status: 403 });
  const codes = new URL(request.url).searchParams.getAll("code");
  const q = new URL(request.url).searchParams.get("q")?.trim();
  if (q) {
    if (q.length > 100 || q.split(/\s+/).length > 12 || codes.length)
      return new Response(null, { status: 400 });
    const filter = buildProductSearchWhere(q);
    const hits = filter
      ? await prisma.product.findMany({
          where: { AND: [buildSellableProductWhere(), filter] },
          select: { code: true, name: true, brand: true },
          orderBy: { code: "asc" },
        })
      : [];
    const groups = getProductSearchTokenGroups(q);
    const ranked = hits
      .map((p) => {
        const label = [p.name, p.brand]
          .join(" ")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase();
        return {
          code: p.code,
          score: groups.filter((g) => g.some((t) => label.includes(t))).length,
        };
      })
      .sort((a, b) => b.score - a.score);
    return Response.json(
      ranked.map((p) => p.code),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (codes.length > 10) return new Response(null, { status: 400 });
  const rows = await prisma.product.findMany({
    where: {
      ...buildSellableProductWhere(),
      ...(codes.length ? { code: { in: codes } } : {}),
    },
    select: {
      code: true,
      name: true,
      brand: true,
      stockUnits: true,
      unitPrice: true,
      wholesalePrice: true,
      wholesaleMinQty: true,
      localImageUrl: true,
      imageUrl: true,
      media: {
        where: { type: "IMAGE" },
        orderBy: { sortOrder: "asc" },
        select: { url: true },
      },
    },
    orderBy: { code: "asc" },
  });
  return Response.json(
    rows.map((p) => {
      const images = [
        ...new Set(
          [p.localImageUrl, p.imageUrl, ...p.media.map((m) => m.url)].filter(
            (v): v is string =>
              !!v &&
              /^\/uploads\/products\/[\w.-]+\.(?:webp|png|jpe?g)$/i.test(v),
          ),
        ),
      ];
      const price = Number(p.unitPrice),
        min = p.wholesaleMinQty,
        bulk = Number(p.wholesalePrice);
      return {
        code: p.code,
        name: getPublicProductName(p.name),
        brand: p.brand,
        stock: p.stockUnits,
        price,
        min,
        bulk:
          min >= 3 && p.stockUnits >= min && bulk > 0 && bulk <= price
            ? bulk
            : null,
        images,
        webImages: catalogPhotoUrls(p.code, { localImageUrl: p.localImageUrl, imageUrl: p.imageUrl,
          media: p.media.map(m => ({ ...m, type: "IMAGE" })) }),
      };
    }),
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
