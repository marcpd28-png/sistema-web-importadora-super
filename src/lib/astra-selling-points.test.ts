import test from "node:test";
import assert from "node:assert/strict";
import {
  sellingPoint,
  guideSelection,
  preference,
} from "./astra-selling-points";
import { planCart } from "./astra-chat-cart";
import { prisma } from "./prisma";

const options = [
  {
    code: "N422",
    name: "Ventilador y enfriador de aire",
    technicalSpecs:
      "- **Velocidad:** 3 velocidades\n- **Alimentación:** USB\n- **Función:** Enfriamiento por evaporación",
    stockUnits: 8,
    unitPrice: 49,
  },
  {
    code: "N2503",
    name: "Ventilador enfriador de aire",
    technicalSpecs:
      "- **Característica 2:** Panel digital\n- **Característica 3:** Temporizador",
    stockUnits: 1,
    unitPrice: 45,
  },
];
const prior = { choices: options.map((p) => p.code) };
test("Compara por función y precio sin prometer mayor cobertura", async () => {
  const larger = guideSelection(options, "Un poco más grande no hay?", prior);
  assert.equal(larger?.kind, "ask");
  assert.match(larger.text, /No tengo confirmado/);
  assert.match(larger.text, /evaporación/);
  assert.match(larger.text, /temporizador/i);
  assert.equal(larger.cart.webOrder, undefined);
  const measurement = await planCart(
    prisma,
    "WHATSAPP",
    "50 cm",
    "P-1234567890",
    larger.cart,
  );
  assert.equal(measurement?.kind, "ask");
  assert.equal(measurement?.cart.webOrder, undefined);
  const pick = guideSelection(options, "¿Cuál me recomiendas?", prior);
  assert.match(pick?.text ?? "", /ahorras S\/ 4\.00/);
  for (const text of [
    "el del temporizador",
    "el más barato",
    "el que tiene temporizador",
  ]) {
    const a = guideSelection(options, text, prior);
    assert.deepEqual(a?.cart.choices, ["N2503"], text);
    assert.equal(a?.cart.proposedQty, 1);
    assert.equal(a?.cart.webOrder, undefined);
  }
});
test("Sin ofertas engañosas ni compras por defecto", () => {
  for (const q of [
    "no, gracias",
    "mi pedido",
    "no quiero el más barato",
    "ya pagué",
    "mejor no",
    "¿por qué me cobras?",
  ])
    assert.equal(preference(q), undefined);
  assert.equal(
    guideSelection(options, "comparalos", { ...prior, quantity: 3 }),
    undefined,
  );
  assert.equal(
    guideSelection([...options].reverse(), "comparalos", prior),
    undefined,
  );
  assert.equal(
    guideSelection(
      [{ ...options[0], stockUnits: 0 }, options[1]],
      "comparalos",
      prior,
    ),
    undefined,
  );
  assert.equal(
    sellingPoint({
      ...options[0],
      technicalSpecs:
        "Función: sin enfriamiento por evaporación\nVelocidad: 3 velocidades no verificadas",
    }),
    "",
  );
});
test("Resume características verificadas de tablet, cámara y reloj", () => {
  const point = (name: string, technicalSpecs: string) =>
    sellingPoint({ name, code: "EX01", technicalSpecs });
  assert.match(
    point(
      "TABLET KIDS",
      "**Pantalla:** IPS de 10,1 pulgadas\n- **Incluye:** Tablet con funda protectora",
    ),
    /Funda protectora incluida y pantalla de 10,1 pulgadas/,
  );
  assert.match(
    point(
      "Cámara de seguridad",
      "- **Incluye:** Panel solar\n- **Característica 2:** Detección de movimiento",
    ),
    /Panel solar incluido y detección de movimiento/,
  );
  assert.match(
    point(
      "REDMI SMART WATCH",
      "**Bluetooth:** 5.3; llamadas Bluetooth y altavoz\n**Pantalla:** AMOLED de 1,96 pulgadas",
    ),
    /Llamadas por Bluetooth con altavoz y pantalla AMOLED/,
  );
});
