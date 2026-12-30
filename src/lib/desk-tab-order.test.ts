import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultDeskTabs, isDeskTabOrder, moveDeskTab } from "./desk-tab-order";

test("Solo se admiten las tres pestañas sin duplicados", () => {
  assert.ok(isDeskTabOrder(["products", "sale", "customer"]));
  for (const order of [null, "sale", ["sale"], ["customer", "sale", "sale"],
    ["customer", "sale", "other"], [...defaultDeskTabs, "products"]]) {
    assert.equal(isDeskTabOrder(order), false);
  }
});

test("Mover a ambos extremos conserva el orden relativo y el lugar de Productos si está oculto", () => {
  const order = moveDeskTab(defaultDeskTabs, [...defaultDeskTabs], "sale", "customer");
  assert.deepEqual(order, ["sale", "customer", "products"]);
  assert.deepEqual(moveDeskTab(order, order, "sale", "products"), defaultDeskTabs);
  assert.deepEqual(moveDeskTab(defaultDeskTabs, ["customer", "sale"], "customer", "sale"),
    ["sale", "products", "customer"]);
});
