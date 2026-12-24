import assert from "node:assert/strict";
import { test } from "node:test";
import { isSimulation } from "./order-scope";
import { ordersHref, parseOrdersFilter } from "../app/admin/orders/filters";
import { salesChat, proofLink } from "./astra-sales-links";

test("legacy fake orders and local mock charges stay out of business totals", () => {
  const manual = { orderNumber: null, culqiChargeId: null, isTest: false };
  assert.equal(isSimulation(manual), false);
  assert.equal(isSimulation({ ...manual, orderNumber: "ORD-SIM-001" }), true);
  assert.equal(isSimulation({ ...manual, orderNumber: "ORD-00023", isTest: true }), true);
  assert.equal(isSimulation({ ...manual, culqiChargeId: "sim_12345" }), true);
  assert.equal(isSimulation({ ...manual, culqiChargeId: "simple12345" }), false);
  assert.equal(isSimulation({ ...manual, orderNumber: "P-2412SIM123" }), false);
});

test("proof filters survive the order detail and back links", () => {
  for (const proof of ["with", "without"] as const) {
    const filter = { status: "REVIEW", page: 2, proof } as const;
    const href = ordersHref(filter, "pedido");
    const detail = new URL(href, "https://store.example");
    assert.equal(detail.pathname, "/admin/orders/pedido");
    const back = parseOrdersFilter(Object.fromEntries(detail.searchParams));
    assert.deepEqual(back, filter);
    assert.equal(ordersHref(back), "/admin/orders" + detail.search);
  }
  assert.equal(ordersHref(parseOrdersFilter({ status: "PAID", proof: "with" })), "/admin/orders?status=PAID");
  assert.equal(ordersHref(parseOrdersFilter({ status: "constructor", page: "-34" })), "/admin/orders?status=all");
});

test("web review links go directly to the selected chat and its private media", () => {
  const source = { channel: "WEB", conversationId: "web_11111111113abc" };
  assert.equal(salesChat(source).href, "/admin/mensajes/web?chat=web_11111111113abc");
  assert.equal(proofLink({ ...source, messageId: "msg_1", attachmentId: "att1" }), "/api/admin/messages/msg_1/media");
});
