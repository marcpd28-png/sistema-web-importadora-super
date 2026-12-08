import { loadEnvConfig } from "@next/env";
import { writeFile } from "node:fs/promises";
import { FacturadorClient } from "@/lib/facturador/client";
import { extractCatalogTechnicalAttributes } from "@/lib/catalog-technical-attributes";
import { getStorefrontCategorySlug } from "@/lib/storefront-taxonomy";

loadEnvConfig(process.cwd());

type ApiRecord = Record<string, unknown>;
type ApiPage = {
  data?: ApiRecord[];
  records?: ApiRecord[];
  meta?: { last_page?: number; total?: number };
};

const DEFAULT_PAGE_SIZE = 100;
const DEFAULT_DELAY_MS = 3_000;
const NON_MANUFACTURER_BRANDS = new Set([
  "S/M", "SIN MARCA", "NULL", "ORIGINAL", "TV BOX", "SUPER", "E99", "HDD",
]);

function recordsOf(payload: ApiPage | ApiRecord[]) {
  return Array.isArray(payload) ? payload : (payload.data ?? payload.records ?? []);
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function referenceValue(record: ApiRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    const string = stringValue(value);
    if (string) return string;
  }
  return "";
}

function isMeaningfulText(value: string) {
  return Boolean(value) && !/^[\s._-]+$/.test(value);
}

function hasUsableImage(value: unknown) {
  const url = stringValue(value).toLowerCase();
  return Boolean(url) && !/imagen-no-disponible|logo\/(?:logo|imagen)/.test(url);
}

function numberValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function increment(counter: Map<string, number>, key: string) {
  counter.set(key, (counter.get(key) ?? 0) + 1);
}

function sortedEntries(counter: Map<string, number>) {
  return [...counter.entries()].sort((left, right) => right[1] - left[1]);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeBrandText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function brandMentions(text: string, brands: string[]) {
  const normalized = normalizeBrandText(text);
  return brands.filter((brand) => {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^A-Z0-9])${escaped}(?=$|[^A-Z0-9])`).test(normalized);
  });
}

function technicalSignals(text: string) {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  return {
    bluetooth: /bluetooth/.test(normalized),
    potencia: /\bpotencia\b|\b\d+(?:[.,]\d+)?\s*(?:w|watts?)\b/.test(normalized),
    bateria: /bateria|\b\d+\s*mah\b/.test(normalized),
    camara: /camara/.test(normalized),
    memoria: /memoria|\b\d+\s*(?:gb|tb)\b/.test(normalized),
    proteccionIp: /\bip\d{2}/.test(normalized),
    usbC: /usb[ -]?c|type[ -]?c/.test(normalized),
    wifi: /wi[ -]?fi/.test(normalized),
  };
}

async function main() {
  const pageSize = Number.parseInt(process.env.FACTURADOR_AUDIT_PAGE_SIZE ?? "", 10) || DEFAULT_PAGE_SIZE;
  const delayMs = Number.parseInt(process.env.FACTURADOR_AUDIT_DELAY_MS ?? "", 10) || DEFAULT_DELAY_MS;
  const maxPages = Number.parseInt(process.env.FACTURADOR_AUDIT_MAX_PAGES ?? "0", 10);
  const reviewLimit = Number.parseInt(process.env.FACTURADOR_AUDIT_REVIEW_LIMIT ?? "30", 10);
  const compactOutput = process.env.FACTURADOR_AUDIT_COMPACT === "1";
  const catalogPath = process.env.FACTURADOR_AUDIT_CATALOG_PATH;
  const catalog: Record<string, unknown>[] = [];
  const client = new FacturadorClient();
  const [categories, rawBrands] = await Promise.all([client.getCategories(), client.getBrands()]);
  const categoryById = new Map<string, string>(
    categories.map((category) => [String(category.id), stringValue(category.name)]),
  );
  const rawBrandNames = rawBrands.map((brand) => normalizeBrandText(stringValue(brand.name)));
  const genericBrandValues = rawBrandNames.filter((brand) => brand && NON_MANUFACTURER_BRANDS.has(brand));
  const brandNameCounts = new Map<string, number>();
  for (const brand of rawBrandNames) if (brand) increment(brandNameCounts, brand);
  const brands = [...new Set(rawBrandNames
    .filter((brand) => brand && !NON_MANUFACTURER_BRANDS.has(brand)))].sort((left, right) => right.length - left.length);
  const firstPage = await client.request<ApiPage>("/items/records", {
    query: { page: 1, per_page: pageSize },
  });
  const apiLastPage = firstPage.meta?.last_page ?? 1;
  const lastPage = maxPages > 0 ? Math.min(apiLastPage, maxPages) : apiLastPage;
  const sourceCategories = new Map<string, number>();
  const commercialCategories = new Map<string, number>();
  const explicitBrandMentions = new Map<string, number>();
  const signals = new Map(Object.keys(technicalSignals("")).map((key) => [key, 0]));
  const technicalAttributes = new Map<string, number>();
  const technicalValues = new Map<string, Map<string, number>>();
  const reviewCandidates: Array<{ code: string; name: string; sourceCategory: string; stock: number }> = [];
  let total = 0;
  let missingCategory = 0;
  let missingName = 0;
  let missingImage = 0;
  let missingFullDescription = 0;
  let productsWithBrandMention = 0;
  let productsWithMultipleBrandMentions = 0;
  let productsWithTechnicalAttributes = 0;

  const processPage = (page: ApiPage) => {
    for (const product of recordsOf(page)) {
      total += 1;
      const code = referenceValue(product, ["item_code", "internal_id", "id"]);
      const name = stringValue(product.description) || stringValue(product.name);
      const fullDescription = stringValue(product.full_description);
      const categoryId = referenceValue(product, ["category_id"]);
      const sourceCategory = categoryById.get(categoryId) ?? "(sin categoría)";
      const stock = numberValue(product.stock);

      if (!categoryId) missingCategory += 1;
      if (!isMeaningfulText(name)) missingName += 1;
      if (!hasUsableImage(product.image_url)) missingImage += 1;
      if (!fullDescription) missingFullDescription += 1;

      increment(sourceCategories, sourceCategory);
      const commercialCategory = getStorefrontCategorySlug({ code, name, category: sourceCategory });
      increment(commercialCategories, commercialCategory);

      const mentions = brandMentions(name, brands);
      if (mentions.length > 0) {
        productsWithBrandMention += 1;
        if (mentions.length > 1) productsWithMultipleBrandMentions += 1;
        for (const brand of mentions) increment(explicitBrandMentions, brand);
      }

      const technicalText = fullDescription || name;
      for (const [signal, found] of Object.entries(technicalSignals(technicalText))) {
        if (found) increment(signals, signal);
      }
      const attributes = extractCatalogTechnicalAttributes(technicalText);
      if (catalogPath) {
        catalog.push({
          idERP: referenceValue(product, ["id"]), sku: code, titulo: name,
          descripcionERP: fullDescription, categoriaIdERP: categoryId || null,
          categoriaPropuesta: commercialCategory === "otros" ? null : commercialCategory,
          marcasMencionadas: mentions, atributosDelTexto: attributes,
          imagenERP: hasUsableImage(product.image_url) ? stringValue(product.image_url) : null,
          stock, activoERP: product.active,
        });
      }
      if (attributes.length > 0) productsWithTechnicalAttributes += 1;
      for (const attribute of attributes) {
        increment(technicalAttributes, attribute.key);
        const values = technicalValues.get(attribute.key) ?? new Map<string, number>();
        increment(values, attribute.value);
        technicalValues.set(attribute.key, values);
      }

      if (commercialCategory === "otros") {
        reviewCandidates.push({ code, name, sourceCategory, stock });
      }
    }
  };

  processPage(firstPage);

  for (let page = 2; page <= lastPage; page += 1) {
    await sleep(delayMs);
    processPage(await client.request<ApiPage>("/items/records", {
      query: { page, per_page: pageSize },
    }));
    console.info(`[audit:facturador] página ${page}/${lastPage}`);
  }

  reviewCandidates.sort((left, right) => right.stock - left.stock || left.code.localeCompare(right.code));
  const other = commercialCategories.get("otros") ?? 0;
  if (catalogPath) {
    const ids = new Set(catalog.map((row) => row.idERP));
    if (lastPage !== apiLastPage || ids.has("") || ids.size !== catalog.length || catalog.length !== Number(firstPage.meta?.total)) {
      throw new Error("No se pudo verificar la integridad del catálogo por ID.");
    }
    await writeFile(catalogPath, JSON.stringify(catalog, null, 2), { flag: "wx", mode: 0o600 });
  }

  const report = {
    auditedAt: new Date().toISOString(),
    apiTotal: firstPage.meta?.total ?? null,
    pagesRead: lastPage,
    total,
    categoryMasterFields: categories.length ? Object.keys(categories[0]).sort() : [],
    categoryMaster: categories
      .map((category) => ({
        id: referenceValue(category, ["id", "category_id", "value", "code"]),
        name: referenceValue(category, ["name", "description", "label"]),
        parentId: referenceValue(category, ["parent_id"]),
        parentName: referenceValue(category, ["parent_name"]),
      }))
      .sort((left, right) => left.name.localeCompare(right.name)),
    brandMasterQuality: {
      totalRecords: rawBrands.length,
      eligibleUniqueBrands: brands.length,
      genericOrNonManufacturerValues: [...new Set(genericBrandValues)].sort(),
      exactNormalizedDuplicates: sortedEntries(brandNameCounts).filter(([, count]) => count > 1),
    },
    sourceCategories: sortedEntries(sourceCategories),
    commercialCategories: sortedEntries(commercialCategories),
    explicitBrandEvidence: {
      masterBrandsConsidered: brands.length,
      productsWithBrandMention,
      productsWithoutBrandMention: total - productsWithBrandMention,
      productsWithMultipleBrandMentions,
      topMentions: sortedEntries(explicitBrandMentions),
    },
    technicalSignals: sortedEntries(signals),
    technicalAttributes: {
      source: "Valores literales de full_description; si falta, del título. Sin inferencias.",
      productsWithTechnicalAttributes,
      coverage: sortedEntries(technicalAttributes),
      topValues: [...technicalValues.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, values]) => [key, sortedEntries(values).slice(0, 12)]),
    },
    dataQuality: {
      missingCategory,
      missingName,
      missingImage,
      missingFullDescription,
      automaticCommercialClassification: total - other,
      manualReview: other,
    },
    reviewCandidates: reviewCandidates.slice(0, Math.max(0, reviewLimit)),
  };

  if (compactOutput) {
    console.log(JSON.stringify({
      auditedAt: report.auditedAt,
      apiTotal: report.apiTotal,
      pagesRead: report.pagesRead,
      total: report.total,
      categoryMaster: report.categoryMaster,
      brandMasterQuality: report.brandMasterQuality,
      commercialCategories: report.commercialCategories,
      explicitBrandEvidence: report.explicitBrandEvidence,
      technicalAttributes: report.technicalAttributes,
      dataQuality: report.dataQuality,
      reviewCandidates: report.reviewCandidates,
    }, null, 2));
    return;
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
