import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { historyRange, salesHistory } from "./sales-history";
import { ordersHref, parseOrdersFilter } from "../app/admin/orders/filters";
import { prisma } from "./prisma";

test("El historial incluye ambos días de Lima y permite límites abiertos", () => {
  const range = historyRange("2024-02-29", "2024-02-29");
  assert.equal(range.start?.toISOString(), "2024-02-29T05:00:00.000Z");
  assert.equal(range.until?.toISOString(), "2024-03-01T05:00:00.000Z");
  assert.equal(historyRange("", "2024-01-01").start, null);
  assert.equal(historyRange("2024-01-01").until, null);
  assert.ok(historyRange("2025-02-29").error);
  assert.ok(historyRange("2024-02-02", "2024-02-01").error);
});

test("El detalle conserva las fechas y la página del historial", () => {
  const params = { view: "history", from: "2024-01-01", to: "2024-01-31", page: "2" };
  const url = ordersHref(parseOrdersFilter(params), "abc");
  assert.equal(url, "/admin/orders/abc?view=history&from=2024-01-01&to=2024-01-31&page=2");
  assert.equal(ordersHref(parseOrdersFilter(params)), url.replace("/abc", ""));
});

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const isolated = process.env.WEB_CHAT_TEST === "1" && db.hostname === "127.0.0.1" &&
  db.searchParams.get("schema") === "astra_sales_orders_review";

test("El historial agrupa los adjuntos por cobro y filtra por confirmación", { skip: !isolated }, async t => {
  const base = randomUUID();
  const start = new Date("2024-02-29T05:00:00Z");
  const last = new Date("2024-03-01T04:59:59.999Z");
  const fixture = { customerName: "Prueba", customerPhone: "", total: "10.25", status: "PAID" as const, createdAt: start };
  const sale = { conversationId: base, receiptId: base, shippingCents: 0, webOffer: false, hadAgent: true };
  t.after(async () => {
    await prisma.astraProof.deleteMany({ where: { conversationId: base } });
    await prisma.order.deleteMany({ where: { id: { startsWith: base } } });
  });
  await prisma.order.create({ data: { ...fixture, id: base, status: "DELIVERED", createdAt: new Date(0),
    astraSale: { create: { ...sale, confirmedAt: last, settlementKey: base,
      proofs: { create: ["IMAGE", "PDF"].map(kind => ({ id: base + kind, kind, channel: "WEB",
        conversationId: base, messageId: base, attachmentId: kind, receivedAt: start })) } } },
  } });
  await prisma.order.create({ data: { ...fixture, id: base + "manual", status: "SHIPPED", createdAt: new Date(0),
    reviews: { create: { actorId: base, action: "PAYMENT_CONFIRMED", previousStatus: "PENDING",
      nextStatus: "PAID", note: "Prueba", createdAt: start } },
  } });
  await prisma.order.create({ data: { ...fixture, id: base + "unconfirmed",
    astraSale: { create: { ...sale, receiptId: base + "pending", paymentReportedAt: start } } } });
  await prisma.order.createMany({ data: [
    { culqiChargeId: base }, { createdAt: new Date(+last + 1) }, { createdAt: new Date(+start - 1) },
    { status: "PENDING" as const }, { status: "CANCELED" as const }, { isTest: true },
    { orderNumber: "ORD-SIM-" + base }, { culqiChargeId: "sim_" + base },
    { adminNotes: "PRUEBA BC AUTORIZADA" },
  ].map((data, i) => ({ ...fixture, ...data, id: base + i })) });
  const range = historyRange("2024-02-29", "2024-02-29");
  if ("error" in range) assert.fail(range.error);
  const result = await salesHistory(prisma, range);
  assert.equal(result.count, 3);
  assert.equal(result.totals[0].amount.toFixed(2), "30.75");
  assert.equal(result.rows[0].id, base);
  assert.equal(result.rows[0].proofs.length, 2);
  assert.ok(result.rows.every(row => !row.estimated));
  await prisma.order.createMany({ data: Array.from({ length: 19 }, (_, i) => ({ ...fixture, id: base + "legacy" + i })) });
  const second = await salesHistory(prisma, range, 2);
  assert.equal(second.count, 22);
  assert.equal(second.rows.length, 2);
  assert.equal(second.page, 2);
  assert.equal(second.totals[0].amount.toFixed(2), "225.50");
});
