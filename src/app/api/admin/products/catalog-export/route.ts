import * as XLSX from "xlsx";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  STOREFRONT_CATEGORIES,
  STOREFRONT_FAMILIES,
  getStorefrontCategorySlug,
} from "@/lib/storefront-taxonomy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPORT_HEADERS = [
  "ID interno", "Código / SKU", "Slug", "ID externo", "Código externo", "Origen externo",
  "Nombre", "Marca", "Categoría ERP", "Categoría registrada", "Familia", "Subcategoría",
  "Slug subcategoría", "Stock", "Unidad", "Unidades por caja", "Mínimo mayorista",
  "Precio unitario", "Precio mayorista", "Precio por caja", "Publicado", "Destacado",
  "Sincronización ERP", "Última sincronización", "SKU de variantes", "ID de QR", "Creado",
  "Actualizado",
] as const;

const familyNames = new Map(STOREFRONT_FAMILIES.map(([slug, name]) => [slug, name]));
const categoryNames = new Map<string, { name: string; family: (typeof STOREFRONT_CATEGORIES)[number][2] }>(
  STOREFRONT_CATEGORIES.map(([slug, name, family]) => [slug, { name, family }]),
);

function asCell(value: unknown) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "toString" in value) return value.toString();
  return value;
}

function formatDate(value: Date | null) {
  return value ? value.toISOString() : "";
}

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "ADMIN" || session.requirePasswordChange) {
    return Response.json({ error: "ADMIN_REQUIRED" }, { status: 401 });
  }

  const products = await prisma.product.findMany({
    select: {
      id: true, code: true, slug: true, externalId: true, externalCode: true, externalSource: true,
      name: true, brand: true, category: true, categoryRef: { select: { name: true } },
      unitLabel: true, unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
      boxPrice: true, unitsPerBox: true, stockUnits: true, isVisible: true, isFeatured: true,
      syncEnabled: true, lastSyncedAt: true, createdAt: true, updatedAt: true,
      qr: { select: { id: true } },
      variants: { select: { sku: true }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }] },
    },
    orderBy: [{ name: "asc" }, { code: "asc" }, { id: "asc" }],
  });

  const rows = products.map((product) => {
    const subcategorySlug = getStorefrontCategorySlug(product);
    const subcategory = categoryNames.get(subcategorySlug);
    const variantSkus = product.variants
      .map((variant) => variant.sku?.trim())
      .filter((sku): sku is string => Boolean(sku))
      .join(" | ");

    return [
      product.id, product.code, product.slug, product.externalId, product.externalCode,
      product.externalSource, product.name, product.brand, product.category,
      product.categoryRef?.name, subcategory ? familyNames.get(subcategory.family) : "",
      subcategory?.name, subcategorySlug, product.stockUnits, product.unitLabel,
      product.unitsPerBox, product.wholesaleMinQty, asCell(product.unitPrice),
      asCell(product.wholesalePrice), asCell(product.boxPrice), product.isVisible ? "Sí" : "No",
      product.isFeatured ? "Sí" : "No", product.syncEnabled ? "Sí" : "No",
      formatDate(product.lastSyncedAt), variantSkus, product.qr?.id,
      formatDate(product.createdAt), formatDate(product.updatedAt),
    ];
  });

  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([[...EXPORT_HEADERS], ...rows]);
  worksheet["!autofilter"] = { ref: "A1:AB" + (rows.length + 1) };
  worksheet["!cols"] = [
    { wch: 25 }, { wch: 18 }, { wch: 42 }, { wch: 18 }, { wch: 18 }, { wch: 18 },
    { wch: 48 }, { wch: 20 }, { wch: 30 }, { wch: 30 }, { wch: 32 }, { wch: 38 },
    { wch: 24 }, { wch: 12 }, { wch: 14 }, { wch: 18 }, { wch: 18 }, { wch: 16 },
    { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 24 },
    { wch: 28 }, { wch: 25 }, { wch: 24 }, { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(workbook, worksheet, "Productos");

  const buffer = XLSX.write(workbook, { bookType: "xlsx", type: "buffer", compression: true });
  const date = new Date().toISOString().slice(0, 10);

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": "attachment; filename=\"catalogo-productos-" + date + ".xlsx\"",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
