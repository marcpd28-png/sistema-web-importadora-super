import { prisma } from "@/lib/prisma";
import { catalogPhotoCode, catalogPhotoUrls } from "@/lib/telegram-product-image";
import { createCatalogJpegResponder } from "@/lib/telegram-product-image-route";

const serve = createCatalogJpegResponder();

export async function GET(request: Request) {
  const { pathname, search } = new URL(request.url);
  const code = catalogPhotoCode(pathname);
  if (!code || search) return serve(request, null);
  const product = await prisma.product.findFirst({
    where: { code, isVisible: true },
    select: { localImageUrl: true, imageUrl: true, media: { where: { type: "IMAGE" }, select: { type: true, url: true } } },
  });
  if (!product || !catalogPhotoUrls(code, product).includes(pathname)) return serve(request, null);
  return serve(request, { localImageUrl: "/uploads/products/" + pathname.split("/").at(-1) });
}
