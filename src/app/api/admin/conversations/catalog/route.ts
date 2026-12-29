import { getMessageCenterSession } from "@/lib/auth";
import { hideFromCatalog } from "@/lib/catalog-visibility";
import { z } from "zod";
import { revalidateProductVisibility } from "@/lib/revalidate-product-visibility";
import { prisma } from "@/lib/prisma";
import {
  buildSellableProductWhere,
  buildProductSearchWhere,
  getProductSearchTokenGroups,
} from "@/lib/store-shared";
import { getPublicProductName } from "@/lib/product-name";
import { catalogPhotoUrls } from "@/lib/telegram-product-image";

const hideProduct = z.strictObject({
  action: z.literal("hide"),
  id: z.string().min(1).max(128),
  code: z.string().min(1).max(64),
});

export async function PATCH(request: Request) {
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!origin || origin.host !== request.headers.get("host") ||
      !["https:", "http:"].includes(origin.protocol) ||
      request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    return new Response(null, { status: 403 });
  const session = await getMessageCenterSession();
  if (!session) return new Response(null, { status: 403 });
  const payload = hideProduct.safeParse(await request.json().catch(() => null));
  if (!payload.success) return new Response(null, { status: 400 });

  const { id, code } = payload.data;
  // The exact pair also protects against an old tab after a code was reassigned.
  const result = await prisma.product.updateMany({
    where: { ...buildSellableProductWhere(), id, code },
    data: hideFromCatalog(session),
  });
  if (!result.count) return new Response(null, { status: 409 });
  revalidateProductVisibility();
  return new Response(null, { status: 204 });
}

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
      id: true,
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
        id: p.id,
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
