import assert from "node:assert/strict";
import test from "node:test";
import { buildBestSellerSnapshot, extractProductSaleRecords, cumulativeSalesRecords, createBestSellerCache, getProductSalesRecords, dashboardSalesRecords, hasMoreReportPages } from "./erp-sales";
import { FacturadorApiError, type FacturadorClient } from "./facturador/client";
import { rankPublicProducts, rankingNotice } from "./erp-public-ranking";
const now = new Date("2026-09-20T12:00:00Z");

test("ordena unidades vendidas y suma líneas del mismo producto", () => {
  const result = buildBestSellerSnapshot([
    { code: "A", quantity: 2, date_of_issue: "2026-09-19" },
    { code: "B", quantity: 8, date_of_issue: "2026-09-19" },
    { code: "A", quantity: 10, date_of_issue: "2026-09-18" },
    { code: "C", quantity: 500, date_of_issue: "2026-07-01" },
    { code: "D", quantity: 500, date_of_issue: "2026-10-01" },
  ], 20, now);
  assert.deepEqual(result.codes, ["A", "B"]);
  assert.equal(result.hasRealSales, true);
});
test("acepta reportes agregados del periodo y distingue acumulados", () => {
  const records = [{ code: "A", quantity: 3 }, { code: "B", quantity: 9 }];
  const period = buildBestSellerSnapshot(records, 20, now, true);
  const accumulated = buildBestSellerSnapshot(records, 20, now, false);
  assert.deepEqual(period.codes, ["B", "A"]);
  assert.equal(period.hasDatedSales, true);
  assert.equal(accumulated.hasDatedSales, false);
  assert.equal(accumulated.summary.insights[0].label, "Acumulado ERP");
});
test("no confunde stock, precio o posición del ERP con ventas", () => {
  const result = buildBestSellerSnapshot([{ code: "A", stock: 900, sale_unit_price: 200 }, { code: "B" }], 20, now);
  assert.deepEqual(result.codes, []);
  assert.equal(result.hasRealSales, false);
});
test("ignora cero, cantidades negativas y documentos anulados", () => {
  const result = buildBestSellerSnapshot([{ code: "A", quantity: 0 }, { code: "B", quantity: -5 }, { code: "C", quantity: 900, status: "ANULADO" }], 20, now, true);
  assert.deepEqual(result.codes, []);
});
test("extrae líneas con producto anidado y hereda fecha del documento sin confundir su ID", () => {
  const rows = extractProductSaleRecords({ data: [
    { id: 99, date_of_issue: "2026-09-19", items: [{ item: { id: 3, internal_id: "A" }, quantity: 7 }] },
    { id: 100, status: "cancelled", items: [{ item: { internal_id: "B" }, quantity: 800 }] },
  ] });
  assert.equal(rows.length, 1);
  assert.deepEqual(buildBestSellerSnapshot(rows, 20, now).codes, ["A"]);
});

test("el total y código de una factura no sustituyen sus productos ni false anula ventas", () => {
  const rows = extractProductSaleRecords({ code: "F001-20", quantity: 99, is_cancelled: "false", items: [
    { code: "A", quantity: 3, is_annulled: "0" },
    { code: "B", quantity: 40, is_annulled: "true" },
  ] });
  const result = buildBestSellerSnapshot(rows, 20, now, true);
  assert.deepEqual(result.codes, ["A"]);
  assert.equal(result.metrics[0].units15, 3);
});

test("un acumulado con fecha de producto no se convierte en ventas fechadas ni usa stock", () => {
  const records = cumulativeSalesRecords([
    { internal_id: "A", total_sold: 20 },
    { internal_id: "B", total_sold: 10, fecha: "2026-09-19", quantity: 901, stock: 500 },
    { internal_id: "C", quantity: 800, stock: 800 },
    { internal_id: "D", total_sold: 999, status: "ANULADO" },
  ]);
  const result = buildBestSellerSnapshot(records, 20, now);
  assert.deepEqual(result.codes, ["A", "B"]);
  assert.equal(result.hasDatedSales, false);
  assert.deepEqual(result.metrics.map(m => m.rotationUnits), [20, 10]);
});

test("últimos 15 días y fecha de emisión respetan medianoche de Lima", () => {
  const rows = [
    { code: "A", quantity: 1, fecha: "2026-12-17" },
    { code: "B", quantity: 2, fecha: "2026-12-18" },
    { code: "C", quantity: 3, fecha: "2027-01-01" },
  ];
  const before = buildBestSellerSnapshot(rows, 20, new Date("2027-01-01T04:59:59Z"), true);
  const after = buildBestSellerSnapshot(rows, 20, new Date("2027-01-01T05:00:00Z"), true);
  assert.deepEqual(before.codes, ["B", "A"]);
  assert.deepEqual(after.codes, ["C", "B"]);
});

test("reporte GET solo ante 405; rango Lima; evita consultas innecesarias de acumulado", async () => {
  const requests: Array<{ path: string; options: { method?: string; body?: unknown; query?: unknown } }> = [];
  const client = {
    async request(path: string, options: { method?: string; body?: unknown; query?: unknown }) {
      requests.push({ path, options });
      if (options.method === "POST") throw new FacturadorApiError("method", 405, null);
      return { data: [{ product: { internal_id: "A" }, quantity: 3, fecha: "2026-12-31" }] };
    },
    async getSalesProducts() { throw new Error("No se debe invocar"); },
  } as unknown as FacturadorClient;
  const date = new Date("2027-01-01T04:59:59Z");
  const result = await getProductSalesRecords(client, 15, date);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map(r => r.options.method), ["POST", "GET"]);
  assert.deepEqual(requests[0].options.body, requests[1].options.query);
  assert.deepEqual(requests[0].options.body, { date_end: "2026-12-31", date_start: "2026-12-17", month_end: "2026-12", month_start: "2026-12", period: "between_dates", type: "sale" });
  assert.equal(result.periodBound, true);
  assert.deepEqual(buildBestSellerSnapshot(result.records, 20, date, true).codes, ["A"]);
});

test("ERP sin permiso en reporte: recupera solo contadores explícitos, o reconoce indisponibilidad", async () => {
  let fallbackAllowedRetry: boolean | undefined;
  const calls: string[] = [];
  let products = [{ internal_id: "A", stock: 1000, quantity: 500, total_sold: 7 }];
  const client = {
    async request(_path: string, options: { method?: string }) {
      calls.push(options.method ?? "GET");
      throw new FacturadorApiError("forbidden", 403, null);
    },
    async getSalesProducts(retry: boolean) { fallbackAllowedRetry = retry; return products; },
  } as unknown as FacturadorClient;
  const result = await getProductSalesRecords(client, 15, now);
  assert.equal(fallbackAllowedRetry, false);
  assert(calls.every(method => method === "POST"));
  assert.equal(result.periodBound, false);
  assert.equal(buildBestSellerSnapshot(result.records, 20, now).metrics[0].rotationUnits, 7);
  products = [{ internal_id: "A", stock: 1000, quantity: 500, total_sold: 0 }];
  await assert.rejects(getProductSalesRecords(client, 15, now), /unavailable/);
});

test("caché ERP: vacío y error se reintentan a los 30s; concurrentes comparten lectura", async () => {
  let time = +now, reads = 0;
  let mode: "empty" | "error" | "valid" = "empty";
  const get = createBestSellerCache(async () => {
    reads++;
    if (mode === "error") throw new Error("ERP offline");
    return buildBestSellerSnapshot(mode === "valid" ? [{ code: "A", quantity: 3 }] : [], 20, new Date(time));
  }, () => time);
  assert.deepEqual((await Promise.all([get(20), get(20)])).map(r => r.codes), [[], []]);
  assert.equal(reads, 1);
  time += 29_999;
  await get(20); assert.equal(reads, 1);
  time += 1; mode = "error";
  assert.deepEqual((await get(20)).codes, []); assert.equal(reads, 2);
  time += 30_000; mode = "valid";
  assert.deepEqual((await get(20)).codes, ["A"]); assert.equal(reads, 3);
});

test("caché ERP conserva último ranking brevemente, no más allá de medianoche", async () => {
  let time = +new Date("2027-01-01T04:40:00Z");
  let fail = false;
  const get = createBestSellerCache(async () => {
    if (fail) throw new Error("ERP offline");
    return buildBestSellerSnapshot([{code: "A", quantity: 3}], 20, new Date(time));
  }, () => time);
  assert.equal((await get(20)).summary.isStale, undefined);
  time += 600_000; fail = true;
  const [, stale] = await Promise.all([get(20), get(20)]);
  assert.equal(stale.summary.isStale, true);
  assert.deepEqual(stale.codes, ["A"]);
  time = +new Date("2027-01-01T05:00:00Z");
  assert.deepEqual((await get(20)).codes, []);
});

test("ranking visible: solo coincidencias exactas normalizadas, nunca variantes no vendidas", () => {
  const products = [
    { code: "A-AZUL", externalCode: null, externalId: "111" },
    { code: "B", externalCode: null, externalId: "222" },
    { code: "A-ROJO", externalCode: "  A-red  ", externalId: "333" },
    { code: "C", externalCode: null, externalId: null },
  ];
  assert.deepEqual(rankPublicProducts(products, [" a-RED ", "222"]).map(p => p.code), ["A-ROJO", "B"]);
  assert.deepEqual(rankPublicProducts(products, ["A"]), []);
  const summary = buildBestSellerSnapshot([{code: "A", quantity: 3}], 20, now).summary;
  assert.match(rankingNotice(summary, 0, 0), /no contiene productos publicados/);
  assert.match(rankingNotice(summary, 1, 0), /estos filtros/);
  assert.match(rankingNotice({...summary, isStale: true}, 1, 1), /Último ranking/);
  assert.match(rankingNotice({...summary, hasRealSales: false}, 0, 0), /no está disponible/);
});

test("la coincidencia canónica vence al alias; un alias ambiguo no inventa ventas", () => {
  const products = [
    { code: "A", externalCode: "COLISION", externalId: null },
    { code: "B", externalCode: "COLISION", externalId: "A" },
  ];
  assert.deepEqual(rankPublicProducts(products, ["COLISION"]), []);
  assert.deepEqual(rankPublicProducts(products, ["A", "COLISION"]).map(p => p.code), ["A"]);
});

test("un reporte de rango parcial y paginado jamás se presenta como ranking completo", () => {
  assert.equal(hasMoreReportPages({data:[{code:"A",quantity:12}],meta:{current_page:1,per_page:20,total:22900}}),true);
  assert.equal(hasMoreReportPages({meta:{current_page:2,last_page:2}}),true);
  assert.equal(hasMoreReportPages({data:[{code:"A",quantity:12}],meta:{current_page:1,per_page:20,total:1}}),false);
});

test("el panel ERP admite solo código y unidades de su sección top productos; no clientes o importes", () => {
  const records = dashboardSalesRecords({data:{top_customers:[{code:"CLIENTE",quantity:9999}],top_products:[{internal_id:"A",quantity:10,total:500},{item:{id:23},units_sold:4,stock:300} ]}});
  assert.deepEqual(records,[{code:"A",quantity:10},{code:"23",quantity:4}]);
  assert.deepEqual(dashboardSalesRecords({data:{top_products:[{internal_id:"A",total:500,stock:100}]}}),[]);
  assert.deepEqual(dashboardSalesRecords({data:{top_products:[{internal_id:"A",quantity:10},{internal_id:"B",total:500}]}}),[]);
});

test("consulta secundaria documentada usa fechas Lima y solo cantidades verificadas", async () => {
  const paths:string[]=[];
  const client = {async request(path:string, options:{body:unknown}){ paths.push(path); if(path==='/reports/general-sale')return {data:[{code:"A",quantity:99}],meta:{per_page:20,total:400}}; assert.deepEqual(options.body,{date_start:"2026-12-19",date_end:"2027-01-02"});return {top_products:[{item_code:"B",units_sold:21}]}; },async getSalesProducts(){throw new Error('No se debe invocar');}} as unknown as FacturadorClient;
  const date=new Date('2027-01-02T09:37:00Z');
  const result=await getProductSalesRecords(client,15,date);
  assert.deepEqual(paths,['/reports/general-sale','/dashboard/data_aditional']);
  assert.equal(result.source,'dashboard');
  assert.deepEqual(buildBestSellerSnapshot(result.records,20,date,true).codes,['B']);
});

test("las notas de crédito negativas reducen unidades y no inflan ranking", () => {
  const rows=extractProductSaleRecords({data:[
    {document_type_description:"Boleta de Venta Electrónica",items:[{code:"A",quantity:10},{code:"B",quantity:8}]},
    {document_type_description:"Nota de Crédito",items:[{code:"A",quantity:-5},{code:"B",quantity:1}]},
    {code:"B",quantity:-999}, {code:"A",quantity:-999,document_type_id:"07",status:"ANULADO"},
  ]});
  const ranked=buildBestSellerSnapshot(rows,20,now,true);
  assert.deepEqual(ranked.codes,['B','A']);
  assert.deepEqual(ranked.metrics.map(m=>m.units15),[8,5]);
  assert.match(rankingNotice({...ranked.summary,isPartial:true},2,2),/Selección del panel/);
});
