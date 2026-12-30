// Run on the deployed source with node --env-file=.env --import tsx.
// Never print database errors, customer data, sales volumes or amounts in CI.
import { PrismaClient } from "@prisma/client";
import { createRequire } from "node:module";
const load = createRequire(import.meta.url);
const { proofFiles } = load("../src/lib/astra-collection.ts");
const { getAdminOrders } = load("../src/lib/orders-service.ts");
const { salesHistory } = load("../src/lib/sales-history.ts");
const { salesReport } = load("../src/lib/astra-sales-report.ts");
const { realOrders } = load("../src/lib/order-scope.ts");
const db = new PrismaClient({ log: [] });

function sameIds(expected, actual) {
  const ids = new Set(actual);
  return actual.length === expected.length && ids.size === actual.length && expected.every(id => ids.has(id));
}

async function verify(tx) {
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  // Each report normally opens its own transaction. Use one read-only snapshot
  // for all pages so a customer sending another file cannot skew the comparison.
  const snapshot = { $transaction: read => read(tx) };
  const now = new Date();
  const orders = await tx.order.findMany({
    where: { ...realOrders, status: { in: ["PENDING", "PAID", "SHIPPED", "DELIVERED"] },
      OR: [{ status: "PENDING" }, { adminNotes: null }, { NOT: { adminNotes: { contains: "PRUEBA BC AUTORIZADA" } } }] },
    select: {
      id: true, status: true, currencySymbol: true,
      reviews: { where: { action: { in: ["MANAGED", "PAYMENT_INCOMPLETE"] } }, select: { action: true } },
      astraSale: { select: { paymentReportedAt: true, confirmedAt: true, settlementKey: true,
        proofs: { where: proofFiles, select: { id: true } } } },
    },
  });
  const pending = orders.filter(o => o.status === "PENDING" && o.currencySymbol === "PEN" &&
    o.astraSale && (o.astraSale.paymentReportedAt || o.astraSale.proofs.length));
  const archived = o => o.reviews.some(r => r.action === "PAYMENT_INCOMPLETE");
  const managed = o => o.reviews.some(r => r.action === "MANAGED");
  const results = {};
  for (const incomplete of [false, true]) {
    const expected = pending.filter(o => archived(o) === incomplete);
    const list = await getAdminOrders({ status: "REVIEW", incomplete, expandReview: true,
      page: Number.MAX_SAFE_INTEGER }, snapshot);
    const label = incomplete ? "archived" : "pending";
    results[label] = list.totalResults === expected.length &&
      sameIds(expected.map(o => o.id), list.orders.map(o => o.id));
    results[label + "Proofs"] = sameIds(
      expected.flatMap(o => o.astraSale.proofs.map(p => p.id)),
      list.orders.flatMap(o => o.astraSale.proofs.map(p => p.id)));
    if (!incomplete) {
      results.managed = list.stats.REVIEW === expected.length && list.awaiting === expected.filter(managed).length &&
        sameIds(expected.filter(managed).map(o => o.id), list.orders.filter(managed).map(o => o.id));
    }
  }
  const paid = orders.filter(o => o.status !== "PENDING" &&
    (!o.astraSale || (o.astraSale.confirmedAt && o.astraSale.settlementKey)));
  const history = [], historyProofs = [];
  for (let page = 1; ; page++) {
    const report = await salesHistory(snapshot, { start: null, until: null }, page);
    for (const row of report.rows) {
      if (row.status === "PENDING") continue;
      history.push(row.id);
      historyProofs.push(...row.proofs.map(p => p.id));
    }
    if (page >= report.pages) break;
  }
  results.confirmed = sameIds(paid.map(o => o.id), history);
  results.confirmedProofs = sameIds(paid.flatMap(o => o.astraSale?.proofs.map(p => p.id) ?? []), historyProofs);
  const files = await tx.astraProof.findMany({ where: { ...proofFiles, orderId: null, receivedAt: { lte: now } }, select: { id: true } });
  const visible = [];
  for (let page = 1; ; page++) {
    const report = await salesReport(snapshot, "todas", 1, "", now, "", page);
    visible.push(...report.unattached.map(p => p.id));
    if (page >= report.filePages) break;
  }
  results.unassigned = sameIds(files.map(p => p.id), visible);
  return results;
}

try {
  const results = await db.$transaction(verify, { isolationLevel: "RepeatableRead", timeout: 30000 });
  console.log("Payment visibility checks", JSON.stringify(results));
  if (Object.values(results).includes(false)) process.exitCode = 1;
} catch {
  console.error("Payment visibility check unavailable.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
