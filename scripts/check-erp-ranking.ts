// Read-only deployment check. Never print provider payloads, product codes,
// quantities, credentials, orders, or customer details.
import { FacturadorApiError, FacturadorClient } from "../src/lib/facturador/client";
import { buildBestSellerSnapshot, getProductSalesRecords } from "../src/lib/erp-sales";
import { rankPublicProducts } from "../src/lib/erp-public-ranking";
import { buildSellableProductWhere } from "../src/lib/store-shared";
import { prisma } from "../src/lib/prisma";

async function check() {
  const now = new Date();
  const result = await getProductSalesRecords(new FacturadorClient(), 15, now, stage => console.log(`ERP ranking ${stage}`));
  const snapshot = buildBestSellerSnapshot(result.records, 1000, now, result.periodBound);
  if (!snapshot.hasRealSales) { console.log("ERP ranking: no verified sales rows; catalog fallback active"); return; }
  const publicProducts = await prisma.product.findMany({ where: buildSellableProductWhere(), select: { code: true, externalCode: true, externalId: true } });
  const ranked = rankPublicProducts(publicProducts, snapshot.codes);
  console.log(ranked.length ? `ERP ranking: verified sales and published matches (${result.source})` : "ERP ranking: verified sales but no published matches");
}
check().catch(error => {
  console.log(`ERP ranking: ${error instanceof FacturadorApiError ? `HTTP ${error.status}` : "source unavailable"}; catalog fallback active`);
}).finally(() => prisma.$disconnect());
