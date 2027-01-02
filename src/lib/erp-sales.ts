import { FacturadorApiError, FacturadorClient } from "@/lib/facturador/client";
import type { FacturadorRecord } from "@/lib/facturador/types";
import type { CatalogSalesSummary } from "@/lib/store-types";

type ErpBestSellerMetric = {
  code: string;
  firstRank: number;
  rotationUnits: number;
  units15: number;
};

type ErpBestSellerSnapshot = {
  codes: string[];
  generatedAt: string | null;
  hasDatedSales: boolean;
  hasRealSales: boolean;
  hasUnitSales: boolean;
  metrics: ErpBestSellerMetric[];
  summary: CatalogSalesSummary;
};

const SALES_LOOKBACK_DAYS = 15;
const SNAPSHOT_TTL_MS = 10 * 60 * 1000;
const SNAPSHOT_ERROR_TTL_MS = 30 * 1000;
const SNAPSHOT_WAIT_BUDGET_MS = 4000;
const SNAPSHOT_MAX_STALE_MS = 30 * 60 * 1000;
const LIMA_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const CODE_KEYS = [
  "internal_id",
  "item_id",
  "item_code",
  "barcode",
  "code",
  "codigo",
  "codigo_interno",
  "item_code_erp",
  "product_code",
  "sku",
];

const UNIT_KEYS = [
  "total_sold",
  "total_sales_quantity",
  "sale_quantity",
  "quantity",
  "qty",
  "quantity_sold",
  "sold_quantity",
  "units_sold",
  "total_quantity",
  "total_units",
  "cantidad",
  "cantidad_vendida",
];

const DATE_KEYS = [
  "date",
  "date_of_issue",
  "sale_date",
  "fecha",
  "fecha_de_emision",
  "fecha_emision",
  "emission_date",
];

const emptySummary: CatalogSalesSummary = {
  generatedAt: null,
  hasDatedSales: false,
  hasRealSales: false,
  hasUnitSales: false,
  insights: [
    { label: "15 días", value: "Sin ventas ERP" },
    { label: "Rotación", value: "Sin unidades" },
  ],
  source: "fallback",
};

const emptySnapshot: ErpBestSellerSnapshot = {
  codes: [],
  generatedAt: null,
  hasDatedSales: false,
  hasRealSales: false,
  hasUnitSales: false,
  metrics: [],
  summary: emptySummary,
};

// Keep a single in-flight ERP read; an empty or failed refresh must not be
// cached as a successful ten-minute snapshot. Stale valid data is only served
// briefly within the same Lima day, clearly identified as such.
export function createBestSellerCache(
  load: (limit: number) => Promise<ErpBestSellerSnapshot>,
  clock: () => number = Date.now,
) {
  let cached: { expiresAt: number; limit: number; value: ErpBestSellerSnapshot } | null = null;
  let pending: Promise<ErpBestSellerSnapshot> | null = null;

  function usablePrevious() {
    if (!cached?.value.hasRealSales || !cached.value.generatedAt) return null;
    const saved = new Date(cached.value.generatedAt);
    const now = new Date(clock());
    if (+now - +saved > SNAPSHOT_MAX_STALE_MS || formatDate(saved) !== formatDate(now)) return null;
    return { ...cached.value, summary: { ...cached.value.summary, isStale: true } };
  }

  function refresh(limit: number) {
    if (!pending) {
      pending = Promise.resolve().then(() => load(limit)).then(snapshot => {
        cached = { expiresAt: clock() + (snapshot.hasRealSales ? SNAPSHOT_TTL_MS : SNAPSHOT_ERROR_TTL_MS), limit, value: snapshot };
        return snapshot;
      }).catch(() => {
        const previous = usablePrevious();
        const value = previous ?? emptySnapshot;
        cached = { expiresAt: clock() + SNAPSHOT_ERROR_TTL_MS, limit: previous && cached ? cached.limit : limit, value };
        return value;
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  return async function getSnapshot(limit: number, waitBudgetMs = SNAPSHOT_WAIT_BUDGET_MS) {
    const now = clock();
    if (cached && cached.expiresAt > now && cached.limit >= limit) {
      const value = cached.value;
      if (!value.generatedAt || formatDate(new Date(value.generatedAt)) === formatDate(new Date(now))) {
        if (!value.summary.isStale || usablePrevious()) return sliceSnapshot(value, limit);
      }
    }
    const previous = usablePrevious();
    const request = refresh(Math.max(limit, cached?.limit ?? 0));
    if (previous) return sliceSnapshot(previous, limit);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const snapshot = await Promise.race([
        request,
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), waitBudgetMs); }),
      ]);
      return snapshot ? sliceSnapshot(snapshot, limit) : emptySnapshot;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

export const getErpBestSellerSnapshot = createBestSellerCache(loadBestSellerSnapshot);

async function loadBestSellerSnapshot(limit: number) {
  const client = new FacturadorClient();
  const now = new Date();
  const result = await getProductSalesRecords(client, SALES_LOOKBACK_DAYS, now);
  const snapshot = buildBestSellerSnapshot(result.records, limit, now, result.periodBound);
  if (result.source === "dashboard") snapshot.summary.isPartial = true;
  return snapshot;
}

function sliceSnapshot(snapshot: ErpBestSellerSnapshot, limit: number): ErpBestSellerSnapshot {
  return {
    ...snapshot,
    codes: snapshot.codes.slice(0, limit),
    metrics: snapshot.metrics.slice(0, limit),
  };
}

export async function getProductSalesRecords(
  client: Pick<FacturadorClient, "request" | "getSalesProducts">,
  days: number,
  now = new Date(),
  diagnostic?: (message: string) => void,
) {
  // The ERP report operates on dates, not UTC instants. Include today and the
  // preceding days in Lima; the local cutoff must agree with the ranking below.
  const endDate = now;
  const startDate = new Date(+endDate - (days - 1) * DAY_MS);
  const productReportPath = process.env.FACTURADOR_PRODUCT_SALES_REPORT_PATH?.trim();
  const reportPaths = [...new Set([
    productReportPath,
    "/reports/general-sale",
  ].filter((value): value is string => Boolean(value)))];
  const fields = {
    date_end: formatDate(endDate), date_start: formatDate(startDate),
    month_end: formatMonth(endDate), month_start: formatMonth(startDate),
  };
  let reportFailed = false;
  for (const [index, path] of reportPaths.entries()) {
    const source = `report-${index + 1}`;
    // The live ERP report uses `between_dates` for a range. The documented
    // `date` example is for a single day. Keep explicitly configured custom
    // reports compatible with their previous contract.
    const reportFields = path === "/reports/general-sale"
      ? { ...fields, period: days > 1 ? "between_dates" : "date", type: "sale" }
      : { ...fields, period: "date" };
    try {
      let payload: unknown;
      try {
        payload = await client.request(path, { body: reportFields, method: "POST", retry: false });
      } catch (error) {
        // Some installations expose the same read-only report as GET. Only
        // retry the method on an explicit 405, not on authorization errors.
        if (!(error instanceof FacturadorApiError) || error.status !== 405) throw error;
        payload = await client.request(path, { query: reportFields, method: "GET", retry: false });
      }
      if (hasMoreReportPages(payload)) {
        diagnostic?.(`${source}: incomplete-paginated-report`);
        continue;
      }
      const reportRecords = extractProductSaleRecords(payload);
      const snapshot = buildBestSellerSnapshot(reportRecords, 1, now, true);
      diagnostic?.(`${source}: ${snapshot.hasRealSales ? "usable" : reportRecords.length ? "no-positive-eligible-sales" : "no-product-lines"}`);
      if (snapshot.hasRealSales) return { records: reportRecords, periodBound: true, source: "report" as const };
    } catch (error) {
      reportFailed = true;
      diagnostic?.(`${source}: ${error instanceof FacturadorApiError ? `http-${error.status}` : "unavailable"}`);
    }
  }

  // Facturador Smart documents this read-only dashboard endpoint as returning
  // top products for the date range. It also returns unrelated data, which
  // is never traversed, logged, or persisted. Use only explicit unit counts
  // with exact product identifiers from the named top-product section.
  // The dashboard can limit its top list, so the UI labels it as a selection.
  try {
    const payload = await client.request("/dashboard/data_aditional", {
      body: { date_start: fields.date_start, date_end: fields.date_end }, method: "POST", retry: false,
    });
    const records = dashboardSalesRecords(payload);
    const usable = buildBestSellerSnapshot(records, 1, now, true).hasRealSales;
    diagnostic?.(`dashboard-top: ${usable ? "usable" : dashboardProductLists(payload).length ? "product-list-without-complete-code-and-quantity" : "no-named-product-list"}`);
    if (usable) return { records, periodBound: true, source: "dashboard" as const };
  } catch (error) {
    reportFailed = true;
    diagnostic?.(`dashboard-top: ${error instanceof FacturadorApiError ? `http-${error.status}` : "unavailable"}`);
  }

  // This endpoint also exposes inventory. Only explicit sales counters may be
  // used, never stock, a default cart quantity, price, or the endpoint's row order.
  // Remove ALL date aliases and extra counters by constructing a new record;
  // cumulative totals do not become dated sales because a product has a fecha.
  const products = await client.getSalesProducts(false);
  const records = cumulativeSalesRecords(products);
  const usable = buildBestSellerSnapshot(records, 1, now, false).hasRealSales;
  diagnostic?.(`accumulated: ${usable ? "usable" : "no-usable-sales"}`);
  if (!usable && reportFailed) throw new Error("ERP sales report unavailable and no verified accumulated sales");
  return { records, periodBound: false, source: "accumulated" as const };
}

function recordObject(value: unknown): FacturadorRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as FacturadorRecord : null;
}

export function hasMoreReportPages(payload: unknown) {
  const root = recordObject(payload);
  if (!root) return false;
  for (const envelope of [root, recordObject(root.data)]) {
    if (!envelope) continue;
    const meta = recordObject(envelope.meta) ?? envelope;
    const current = getFirstNumber(meta, ["current_page", "page"]) ?? 1;
    const last = getFirstNumber(meta, ["last_page", "total_pages"]);
    const total = getFirstNumber(meta, ["total"]);
    const perPage = getFirstNumber(meta, ["per_page", "page_size"]);
    if ((last !== null && (last > 1 || current > 1)) || (total !== null && perPage !== null && perPage > 0 && (total > perPage || current > 1))) return true;
    const links = recordObject(envelope.links);
    if (typeof links?.next === "string" && links.next) return true;
  }
  return false;
}

function dashboardProductLists(payload: unknown): unknown[][] {
  const root = recordObject(payload);
  if (!root) return [];
  const lists: unknown[][] = [];
  const envelopes = [root, recordObject(root.data), recordObject(root.result), recordObject(recordObject(root.data)?.data)];
  const keys = ["top_products_by_quantity", "top_products", "topProducts", "top_items", "best_selling_products"];
  for (const container of envelopes) {
    if (!container) continue;
    for (const key of keys) {
      const value = container[key];
      const section = recordObject(value);
      const rows = Array.isArray(value) ? value : Array.isArray(section?.data) ? section.data : [];
      if (rows.length) lists.push(rows);
    }
  }
  return lists;
}

export function dashboardSalesRecords(payload: unknown): FacturadorRecord[] {
  for (const rows of dashboardProductLists(payload)) {
      const records = rows.flatMap(value => {
        const row = recordObject(value);
        if (!row || isCancelledSale(row)) return [];
        const item = recordObject(row.item ?? row.product);
        const code = getFirstString(row, CODE_KEYS) ?? (item && (getFirstString(item, CODE_KEYS) ?? getFirstString(item, ["id"])));
        // Do not use `total`, turnover, sales amount, stock, or chart values.
        const units = getFirstNumber(row, ["units_sold", "quantity_sold", "sold_quantity", "total_sold", "total_sales_quantity", "cantidad_vendida", "total_quantity", "quantity"]);
        return code && units !== null && units > 0 ? [{ code, quantity: units }] : [];
      });
      // Never combine lists from different dashboard sections or silently
      // publish a partial parse of a particular list.
      if (records.length === rows.length) return records;
  }
  return [];
}

export function cumulativeSalesRecords(products: FacturadorRecord[]) {
  return products.flatMap(record => {
    if (isCancelledSale(record)) return [];
    const code = getFirstString(record, CODE_KEYS);
    const sold = getFirstNumber(record, ["total_sold", "total_sales_quantity", "sale_quantity", "quantity_sold", "sold_quantity", "units_sold", "cantidad_vendida"]);
    return code && sold !== null ? [{ code, quantity: sold }] : [];
  });
}

export function buildBestSellerSnapshot(records: FacturadorRecord[], limit: number, now = new Date(), periodBound = false): ErpBestSellerSnapshot {
  const lookbackStart = formatDate(new Date(+now - (SALES_LOOKBACK_DAYS - 1) * DAY_MS));
  const lookbackEnd = formatDate(now);

  const metricsByCode = new Map<string, ErpBestSellerMetric>();
  let hasDatedSales = periodBound;
  let hasUnitSales = false;

  records.forEach((record, index) => {
    const code = getFirstString(record, CODE_KEYS)?.toUpperCase();

    if (!code) {
      return;
    }

    const units = getFirstNumber(record, UNIT_KEYS);
    const saleDate = getFirstDate(record, DATE_KEYS);
    // The live ERP emits signed negatives for credit notes. Subtract only
    // explicitly identified negative credit-note lines, not arbitrary negative
    // inventory/adjustment rows; a positive credit note is not a sale.
    const credit = isCreditNote(record);
    const safeUnits = units === null ? 0 : credit ? Math.min(0, units) : Math.max(0, units);
    if (isCancelledSale(record)) return;

    if (units !== null) {
      hasUnitSales = true;
    }

    if (saleDate) {
      hasDatedSales = true;
    }

    const metric = metricsByCode.get(code) ?? {
      code,
      firstRank: index,
      rotationUnits: 0,
      units15: 0,
    };

    metric.firstRank = Math.min(metric.firstRank, index);
    metric.rotationUnits += safeUnits;

    if ((saleDate && formatDate(saleDate) >= lookbackStart && formatDate(saleDate) <= lookbackEnd && saleDate <= now) || (!saleDate && periodBound)) {
      metric.units15 += safeUnits;
    }

    metricsByCode.set(code, metric);
  });

  const metrics = Array.from(metricsByCode.values()).filter(metric => hasDatedSales ? metric.units15 > 0 : metric.rotationUnits > 0).sort((left, right) => {
    if (hasDatedSales && hasUnitSales) {
      return (
        right.units15 - left.units15 ||
        right.rotationUnits - left.rotationUnits ||
        left.firstRank - right.firstRank
      );
    }

    if (hasUnitSales) {
      return right.rotationUnits - left.rotationUnits || left.firstRank - right.firstRank;
    }

    return left.firstRank - right.firstRank;
  });

  const codes = metrics.slice(0, limit).map((metric) => metric.code);
  const generatedAt = now.toISOString();
  const totalUnits15 = metrics.reduce((sum, metric) => sum + metric.units15, 0);
  const topRotationUnits = metrics[0]?.rotationUnits ?? 0;
  const hasRealSales = hasUnitSales && metrics.length > 0;

  return {
    codes: hasRealSales ? codes : [],
    generatedAt,
    hasDatedSales,
    hasRealSales,
    hasUnitSales,
    metrics,
    summary: {
      generatedAt,
      hasDatedSales,
      hasRealSales,
      hasUnitSales,
      insights: [
        {
          label: hasDatedSales ? "15 días" : "Acumulado ERP",
          value: hasRealSales ? `${formatCompactUnits(hasDatedSales ? totalUnits15 : metrics.reduce((sum, metric) => sum + metric.rotationUnits, 0))} und.` : "Sin ventas ERP",
        },
        {
          label: "Rotación",
          value: hasRealSales ? `${formatCompactUnits(topRotationUnits)} und. top` : "Sin unidades",
        },
      ],
      source: hasRealSales ? "erp" : "fallback",
    },
  };
}

export function extractProductSaleRecords(payload: unknown) {
  const records: FacturadorRecord[] = [];
  collectProductSaleRecords(payload, records, null, false);
  return records;
}

function collectProductSaleRecords(value: unknown, records: FacturadorRecord[], inheritedDate: Date | null, inheritedCredit: boolean) {
  if (!value || typeof value !== "object") {
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectProductSaleRecords(item, records, inheritedDate, inheritedCredit);
    }

    return;
  }

  const record = value as FacturadorRecord;
  if (isCancelledSale(record)) return;
  const recordDate = getFirstDate(record, DATE_KEYS) ?? inheritedDate;
  const credit = inheritedCredit || isCreditNote(record);
  // A document code/total must not mask its individual product lines.
  const lines = record.items ?? record.details;
  if (Array.isArray(lines)) {
    collectProductSaleRecords(lines, records, recordDate, credit);
    return;
  }
  const item = record.item ?? record.product;
  const nestedItem = item && typeof item === "object" && !Array.isArray(item) ? item as FacturadorRecord : null;
  const saleRecord = nestedItem ? { ...nestedItem, ...record, internal_id: nestedItem.internal_id ?? nestedItem.code, item_id: record.item_id ?? nestedItem.id } : record;

  if (hasProductSaleShape(saleRecord)) {
    records.push({ ...saleRecord, ...(recordDate ? { date_of_issue: recordDate.toISOString() } : {}),
      ...(credit ? { document_type_id: "07" } : {}) });
    return;
  }

  for (const nestedValue of Object.values(record)) {
    collectProductSaleRecords(nestedValue, records, recordDate, credit);
  }
}

function hasProductSaleShape(record: FacturadorRecord) {
  return Boolean(getFirstString(record, CODE_KEYS) && getFirstNumber(record, UNIT_KEYS));
}

function isCreditNote(record: FacturadorRecord) {
  return String(record.document_type_id ?? "").padStart(2, "0") === "07" || /nota de cr[eé]dito/i.test(String(record.document_type_description ?? ""));
}

function isCancelledSale(record: FacturadorRecord) {
  const flag = (value: unknown) => value === true || value === 1 || value === "1" || value === "true";
  return flag(record.is_cancelled) || flag(record.is_annulled) || /cancel|anulad|void/i.test(String(record.status ?? ""));
}

function getFirstString(record: FacturadorRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }

  return null;
}

function getFirstNumber(record: FacturadorRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === "string") {
      const normalized = value.replace(",", ".").trim();
      if (!normalized) continue;
      const parsed = Number(normalized);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return null;
}

function getFirstDate(record: FacturadorRecord, keys: string[]) {
  for (const key of keys) {
    const value = record[key];

    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value;
    }

    if (typeof value === "string" || typeof value === "number") {
      const local = typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.test(value)
        ? (value.length === 10 ? `${value}T00:00:00-05:00` : `${value.replace(" ", "T")}-05:00`) : value;
      const parsed = new Date(local);

      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
  }

  return null;
}

function formatCompactUnits(value: number) {
  return new Intl.NumberFormat("es-PE", {
    maximumFractionDigits: 1,
    notation: "compact",
  }).format(value);
}

function formatDate(date: Date) {
  return new Date(+date - LIMA_OFFSET_MS).toISOString().slice(0, 10);
}

function formatMonth(date: Date) {
  return formatDate(date).slice(0, 7);
}
