import assert from "node:assert/strict";
import test from "node:test";
import { cartonRequest, shippingQuestion } from "./astra-commerce";
import { customerSpelling } from "./astra-spelling";
import { normalizeRequest } from "./astra-sales-context";
import { orderConfirmation } from "./astra-chat-cart";
import { orderUnitPrice } from "./web-order";

test("Corrige consultas breves conservando referencias, marcas y cifras", () => {
  assert.equal(
    normalizeRequest("Kiero el presio del vemtilador d techo Opalux 30W"),
    "quiero el precio del ventilador de techo opalux 30w",
  );
  assert.equal(normalizeRequest("quisirra presios x mallor"), "quisiera precios por mayor");
  assert.equal(normalizeRequest("q inclulle el VM120"), "que incluye el vm120");
  assert.equal(customerSpelling("tacho de basura"), "tacho de basura");
  assert.equal(customerSpelling("ventialdor opalux"), "ventilador opalux");
  for (const raw of [
    "P-ADB7340000",
    "VENTILADR-32",
    "QRO-25",
    "https://ejemplo.com/kiero",
    "Pagué 100.50 ref 111222333",
  ])
    assert.equal(customerSpelling(raw), raw);
  for (const raw of [
    "confimo mi pedido",
    "no confirmo",
    "comfirmo",
    "confirmo 2",
    "Confirmo mi pedido pero cancela",
  ])
    assert.equal(orderConfirmation(raw), null);
});
test("Deriva ventas por cajón sin confundirlas con características, contenidos o reclamos", () => {
  for (const q of [
    "kiero 2 kajon de VM120",
    "por cajón",
    "po cajon",
    "a cuanto la caja completa",
    "un cajón",
    "precio x caja",
    "Venden por cajas",
    "Precio del cajón",
    "cuánto cuesta la caja",
    "precio por cajón VM120",
  ])
    assert.ok(cartonRequest(q), q);
  for (const q of [
    "qué incluye la caja",
    "q trae la caja",
    "kiero una caja de herramientas",
    "me llegó la caja rota",
    "no quiero un cajón",
    "precio por mayor",
    "foto de la caja",
    "viene en caja",
    "ventilador en caja azul",
    "cuanto cuesta el tacho",
    "cajón peruano",
  ])
    assert.equal(cartonRequest(q), false, q);
});
test("Consulta de flete o cobertura sin confundir un pedido nuevo ni una demora", () => {
  for (const q of [
    "kuanto kuesta el enbio a Lima",
    "cosots de envios",
    "asen enbios a probincia",
    "precio del delivery",
    "a cuanto el flete",
    "envíos a cusco",
  ])
    assert.ok(shippingQuestion(q), q);
  for (const q of [
    "quiero tres ventiladores con envío",
    "mi envío no llega",
    "seguimiento de envío",
    "pagué el envío",
  ])
    assert.equal(shippingQuestion(q), false, q);
});
test("Se cobra la tarifa publicada por modelo desde tres, sin inventar rebajas", () => {
  const row = {
    unitPrice: 50,
    wholesaleMinQty: 3,
    wholesalePrice: 41,
    mode: "unit" as const,
    boxPrice: 100,
    quantity: 3,
  };
  assert.equal(orderUnitPrice({ ...row, quantity: 2 }), 50);
  assert.equal(orderUnitPrice(row), 41);
  assert.equal(orderUnitPrice({ ...row, wholesalePrice: null }), 50);
  assert.equal(orderUnitPrice({ ...row, wholesalePrice: 0 }), 50);
});
