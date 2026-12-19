import { loadEnvConfig } from "@next/env";
import { FacturadorClient } from "@/lib/facturador/client";
import { getStorefrontCategorySlug } from "@/lib/storefront-taxonomy";

loadEnvConfig(process.cwd());

type ApiRecord = Record<string, unknown>;
type ApiPage = { data?: ApiRecord[]; records?: ApiRecord[]; meta?: { last_page?: number; total?: number } };

const NON_MANUFACTURER_BRANDS = new Set([
  "S/M", "SIN MARCA", "NULL", "ORIGINAL", "TV BOX", "SUPER", "E99", "HDD",
]);

function recordsOf(payload: ApiPage | ApiRecord[]) {
  return Array.isArray(payload) ? payload : (payload.data ?? payload.records ?? []);
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function number(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(text(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isActive(value: unknown) {
  return value === true || value === 1 || value === "1";
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
}

function getExplicitBrand(name: string, brands: string[]) {
  const normalizedName = normalize(name);
  const matches = brands.filter((brand) => {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^A-Z0-9])${escaped}(?=$|[^A-Z0-9])`).test(normalizedName);
  });
  return matches.length === 1 ? matches[0] : null;
}

function categoryEvidence(code: string) {
  const readable = code.replace(/^[^a-z0-9]+/i, "");
  if (/^BT\d/i.test(readable)) return {
    category: "audifonos",
    evidence: "Serie BT: familia de audífonos validada en el inventario histórico",
  };
  if (/^CR\d/i.test(readable)) return {
    category: "cargadores",
    evidence: "Serie CR: familia de cargadores validada en el inventario histórico",
  };
  if (/^CE\d/i.test(readable)) return {
    category: "celulares",
    evidence: "Serie CE: familia de celulares validada en el inventario histórico",
  };
  return null;
}

function sleep(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function main() {
  const pageSize = Number.parseInt(process.env.FACTURADOR_PROPOSAL_PAGE_SIZE ?? "100", 10);
  const delayMs = Number.parseInt(process.env.FACTURADOR_PROPOSAL_DELAY_MS ?? "3000", 10);
  const limit = Number.parseInt(process.env.FACTURADOR_PROPOSAL_LIMIT ?? "100", 10);
  const maxPages = Number.parseInt(process.env.FACTURADOR_PROPOSAL_MAX_PAGES ?? "0", 10);
  const includeCandidates = process.env.FACTURADOR_PROPOSAL_INCLUDE_CANDIDATES === "1";
  const client = new FacturadorClient();
  const rawBrands = await client.getBrands();
  const brands = [...new Set(rawBrands
    .map((brand) => normalize(text(brand.name)))
    .filter((brand) => brand && !NON_MANUFACTURER_BRANDS.has(brand)))];
  const first = await client.request<ApiPage>("/items/records", { query: { page: 1, per_page: pageSize } });
  const candidates: Array<{
    code: string;
    name: string;
    stock: number;
    category: string;
    categoryEvidence: string;
    brand: string | null;
    brandEvidence: string | null;
    hasUsableImage: boolean;
  }> = [];

  const consider = (record: ApiRecord) => {
    const code = text(record.item_code) || text(record.internal_id) || text(record.id);
    const name = text(record.description) || text(record.name);
    const stock = number(record.stock);
    const series = categoryEvidence(code);
    if (!series || !name || stock <= 0 || !isActive(record.active)) return;
    if (record.category_id != null && String(record.category_id).trim()) return;
    const imageUrl = text(record.image_url).toLowerCase();
    if (!imageUrl || /imagen-no-disponible|logo\/(?:logo|imagen)/.test(imageUrl)) return;
    const category = getStorefrontCategorySlug({ code: "", name });
    if (category !== series.category) return;
    const brand = getExplicitBrand(name, brands);
    candidates.push({
      code,
      name,
      stock,
      category,
      categoryEvidence: series.evidence,
      brand,
      brandEvidence: brand ? "Mención explícita en el título" : null,
      hasUsableImage: Boolean(imageUrl) && !/imagen-no-disponible|logo\/(?:logo|imagen)/.test(imageUrl),
    });
  };

  for (const record of recordsOf(first)) consider(record);
  const apiLastPage = first.meta?.last_page ?? 1;
  const lastPage = maxPages > 0 ? Math.min(apiLastPage, maxPages) : apiLastPage;
  for (let page = 2; page <= lastPage; page += 1) {
    await sleep(delayMs);
    const payload = await client.request<ApiPage>("/items/records", { query: { page, per_page: pageSize } });
    for (const record of recordsOf(payload)) consider(record);
    console.info(`[proposal:facturador] página ${page}/${lastPage}`);
  }

  candidates.sort((left, right) => right.stock - left.stock || left.code.localeCompare(right.code));
  const selected = candidates.slice(0, Math.max(0, limit));
  const withExplicitBrand = selected.filter((candidate) => candidate.brand).length;
  const proposal = {
    generatedAt: new Date().toISOString(),
    mode: "SOLO_PROPUESTA_SIN_ESCRITURA",
    eligibleHighConfidence: candidates.length,
    selected: selected.length,
    selectedWithExplicitBrand: withExplicitBrand,
    selectedWithUsableImage: selected.filter((candidate) => candidate.hasUsableImage).length,
    ...(includeCandidates ? { candidates: selected } : {}),
  };
  console.log(JSON.stringify(proposal, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
