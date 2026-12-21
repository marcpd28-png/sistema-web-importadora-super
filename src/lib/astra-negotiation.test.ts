import test from "node:test";
import assert from "node:assert/strict";
import { spendingLimit, comparable } from "./astra-sales-followup";
import { technicalIntent, technicalReply } from "./astra-negotiation";
import { prisma } from "./prisma";
import { headsetDetails, batteryDetail } from "./astra-negotiation";
test("Distingue batería suelta, estación, potencia y capacidad sin inferir la unidad", async () => {
  const prior: import("./astra-chat-cart").Cart = {
    technicalChoice: "wattage",
  };
  const a = await technicalReply(
    prisma,
    "WHATSAPP",
    "P-1234567890",
    "",
    ["Yo estoy buscando baterías de litio de 3000"],
    prior,
  );
  assert.equal(a?.cart.batteryValue, 3000);
  assert.equal(a?.cart.batteryUnit, undefined);
  assert.match(a!.text, /mAh/);
  const second = batteryDetail(["3000 mAh"], a!.cart);
  assert.equal(second?.batteryUnit, "mAh");
  const b = await technicalReply(
    prisma,
    "WHATSAPP",
    "P-1234567890",
    "",
    ["suelta"],
    second!,
  );
  assert.match(b!.text, /3000 mAh/);
  assert.equal(b!.cart.webOrder, undefined);
  for (const s of [
    "ya no quiero",
    "pago 3000",
    "3000.50",
    "cancela 3000",
    "3000 W y 2000 Wh",
  ])
    assert.equal(batteryDetail([s], a!.cart), undefined);
});
test("Recoge marca, modelo y app por partes sin asumir el conector", () => {
  const a = headsetDetails("mi telefono es samsung", {});
  assert.match(a!.text, /Samsung/);
  assert.match(a!.text, /aplicación/);
  const b = headsetDetails("galaxy a54", a!.cart);
  assert.match(b!.text, /aplicación/);
  assert.doesNotMatch(b!.text, /modelo/);
  const c = headsetDetails("por facebook", b!.cart);
  assert.match(c!.text, /micrófono externo/);
  assert.equal(c!.cart.headsetPort, undefined);
  assert.equal(c!.cart.webOrder, undefined);
  assert.equal(headsetDetails("no quiero samsung", {}), undefined);
  assert.equal(headsetDetails("1", a!.cart), undefined);
});
import { planCart } from "./astra-chat-cart";
import { continueNegotiation } from "./astra-affirmative";

test("Las especificaciones de salida no generan carritos ni pagos aunque empiecen con una", async () => {
  const previous =
    "1. Estación 3K3200 de 3000 W\n2. Necesito una salida de 3200 W";
  for (const channel of ["WHATSAPP", "MESSENGER"] as const) {
    for (const q of [
      "Una salida de 3200",
      "3200W",
      "necesito una salida de 3.200 W",
      "2",
      "potencia de salida de 3200 vatios",
    ]) {
      const a = await technicalReply(
        prisma,
        channel,
        "P-1234567890",
        previous,
        [q],
        { technicalChoice: "power" },
      );
      assert.equal(a?.kind, "ask", q);
      assert.match(a.text, /3200 Wh/);
      assert.equal(a.cart.webOrder, undefined);
    }
    const unrelated = await planCart(
      prisma,
      channel,
      "Una salida de 3200",
      "P-1234567890",
      { asking: true },
    );
    assert.equal(unrelated?.kind, "ask");
    assert.equal(unrelated.cart.webOrder, undefined);
  }
});
test("Responde primero sobre la diadema y protege los cambios de intención", async () => {
  const parts = [
    "Mejor dime como es la función del micrófono de diadema",
    "Yo quiero transmitir desde mi teléfono",
  ];
  for (const texts of [parts, [...parts].reverse(), [parts[0]]]) {
    const a = await technicalReply(
      prisma,
      "WHATSAPP",
      "P-1234567890",
      "",
      texts,
      { technicalChoice: "connector" },
    );
    assert.equal(a?.cart.technicalChoice, "headset");
    assert.match(a.text, /capta tu voz/);
    assert.equal(a.cart.webOrder, undefined);
  }
  assert.equal(
    await technicalReply(
      prisma,
      "WHATSAPP",
      "P-1234567890",
      "",
      [parts[0], "Ya no quiero"],
      { technicalChoice: "connector" },
    ),
    undefined,
  );
});
test("La aceptación de una verificación técnica no es una compra", async () => {
  const a = await continueNegotiation(
    prisma,
    "MESSENGER",
    "sí",
    "P-1234567890",
    {},
    "¿Quieres que una asesora lo verifique?",
  );
  assert.equal(a?.kind, "technical");
  assert.equal(a.cart.webOrder, undefined);
});

test("Separa presupuesto de cantidad, pago y precio propuesto", () => {
  assert.equal(spendingLimit("Mi presupuesto es S/ 250.00"), 25000);
  assert.equal(spendingLimit("Solo tengo 180 soles"), 18000);
  for (const s of [
    "200",
    "3 unidades",
    "ya pagué 250",
    "hasta 3 unidades",
    "tengo hasta 999999999",
    "solo tengo -20",
    "hasta 3%",
    "hasta 1,200",
  ])
    assert.equal(spendingLimit(s), undefined, s);
  assert.equal(
    comparable("SMART WATCH NEGRO", "CORREA SMART WATCH NEGRO"),
    false,
  );
  assert.equal(comparable("SMART WATCH NEGRO", "SMARTWATCH BLACK"), true);
  assert.equal(comparable("TABLET KIDS", "TABLET TAB 20"), false);
  assert.equal(
    comparable("ENFRIADOR DE AIRE", "ENFRIADOR DE AIRE PARA CELULAR"),
    false,
  );
});
test("La potencia del equipo no se deduce del nombre del modelo", async () => {
  const previous =
    "¿Buscas una estación modelo 3K3200 o necesitas una salida de 3200 W?";
  const a = await technicalReply(
    prisma,
    "WHATSAPP",
    "P-1234567890",
    previous,
    ["Si"],
    {},
  );
  assert.equal(a?.cart.technicalChoice, "power");
  assert.equal(a?.cart.webOrder, undefined);
  const b = await technicalReply(
    prisma,
    "WHATSAPP",
    "P-1234567890",
    a!.text,
    ["2"],
    a!.cart,
  );
  assert.match(b?.text ?? "", /3000 W/);
  assert.equal(b?.cart.webOrder, undefined);
  assert.equal(technicalIntent(previous, ["No gracias"]), undefined);
});
test("Mensajes separados sobre transmisiones conservan el teléfono sin prometer compatibilidad con PC", async () => {
  const previous = "¿Vas a transmitir desde un celular o una computadora?";
  const texts = [
    "Desde un teléfono",
    "Voy a transmitir",
    "Pero mas adelante voy a poner desde una computadora tambn",
  ];
  for (const c of ["WHATSAPP", "MESSENGER"] as const) {
    const a = await technicalReply(
      prisma,
      c,
      "P-1234567890",
      previous,
      texts,
      {},
    );
    assert.equal(a?.cart.technicalChoice, "connector");
    assert.match(a!.text, /USB-C/);
    assert.equal(a?.cart.webOrder, undefined);
    assert.equal(
      technicalIntent(previous, ["Desde un teléfono", "Ya no quiero"]),
      undefined,
    );
  }
});
