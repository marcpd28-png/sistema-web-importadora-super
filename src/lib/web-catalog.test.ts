import assert from "node:assert/strict";
import test from "node:test";
import { catalogKey, catalogLine, groupWebProducts, type WebProduct } from "./web-catalog";

const item: WebProduct = {
  id: "1", name: "Audífonos", code: "BT-405", category: "Audio", image: null,
  price: 45, wholesale: 39, min: 3, stock: 8,
};

test("el catálogo agrupa todas las referencias y reconoce búsquedas sin tildes o guiones", () => {
  const rows = Array.from({ length: 327 }, (_, i) => ({ ...item, id: String(i), code: "BT-" + i }));
  const groups = groupWebProducts([...rows, { ...item, category: "Hogar" }]);
  assert.deepEqual(groups.map(group => group.items.length), [327, 1]);
  assert.equal(catalogKey(item.name), "audifonos");
  assert.equal(catalogKey(item.code), "bt405");
});

test("la selección usa el mínimo mayorista, respeta el stock y considera unidades y cajas del carrito", () => {
  assert.equal(catalogLine(item, [], 2).subtotal, 90);
  assert.equal(catalogLine(item, [], 3).subtotal, 117);
  const cart = [
    { code: item.code, mode: "box" as const, quantity: 1, unitsPerBox: 4 },
    { code: item.code, mode: "unit" as const, quantity: 2, unitsPerBox: 4 },
  ];
  assert.equal(catalogLine(item, cart, 1).price, 39);
  assert.equal(catalogLine(item, cart, 5).quantity, 2);
  assert.equal(catalogLine({ ...item, stock: 0 }, [], 1).quantity, 0);
  assert.equal(catalogLine({ ...item, wholesale: null }, [], 3).subtotal, 135);
});
