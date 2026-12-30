import test from "node:test";
import assert from "node:assert/strict";
import type { Prisma, PrismaClient } from "@prisma/client";
import { salesReport } from "./astra-sales-report";
import { realOrders } from "./order-scope";

const now = new Date("2026-12-29T20:46:00Z");

function fixture() {
  const queries: Prisma.OrderFindManyArgs[] = [];
  const sale = { confirmedAt: now, channel: "WEB", paymentSource: "STAFF", settlementKey: "private" };
  const row = { orderNumber: "P132", paymentMethod: "YAPE", status: "PAID", astraSale: sale };
  const tx = {
    order: {
      aggregate: async () => ({ _sum: { total: 65 }, _count: 1 }),
      count: async () => 6,
      findMany: async (args: Prisma.OrderFindManyArgs) => {
        queries.push(args);
        return [
          row,
          { ...row, status: "SHIPPED", astraSale: { ...sale, paymentSource: "BANK" } },
          { ...row, status: "PENDING", astraSale: { ...sale, confirmedAt: null, paymentReportedAt: now } },
          { ...row, astraSale: { ...sale, settlementKey: null } },
          { ...row, status: "CANCELED" },
          { ...row, astraSale: { ...sale, paymentSource: null } },
        ];
      },
    },
    astraProof: { count: async () => 0, findMany: async () => [] },
    astraCheckout: { findMany: async () => [] },
  };
  const db = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as unknown as PrismaClient;
  return { db, queries };
}

test("La búsqueda mantiene las exclusiones de pruebas y ordena los cobros por confirmación", async () => {
  const { db, queries } = fixture();
  await salesReport(db, "hoy", 1, "paid", now, "WEB", 1, " Ana_5% ");
  const { where, orderBy } = queries[0];
  const term = { contains: "Ana\\_5\\%", mode: "insensitive" };
  assert.deepEqual(where?.AND, [
    realOrders,
    { OR: [{ adminNotes: null }, { NOT: { adminNotes: { contains: "PRUEBA BC AUTORIZADA" } } }] },
    { OR: [{ orderNumber: term }, { customerName: term }, { customerPhone: term }] },
  ]);
  assert.deepEqual(where?.astraSale, { is: {
    channel: "WEB", confirmedAt: { gte: new Date("2026-12-29T05:00:00Z"), lte: now }, settlementKey: { not: null },
  } });
  assert.deepEqual(orderBy, [{ astraSale: { confirmedAt: "desc" } }, { id: "desc" }]);
});

test("Compartir requiere pago confirmado y nunca expone la clave de liquidación", async () => {
  const { db } = fixture();
  const report = await salesReport(db, "todas", 1, "", now);
  assert.deepEqual(report.rows.map(row => row.canShare), [true, true, false, false, false, false]);
  assert.ok(report.rows.every(row => !("settlementKey" in row.astraSale)));
});
