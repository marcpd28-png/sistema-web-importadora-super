import { measureSteps, chooseStep, stepText } from "./astra-coaching";
import {advisorSignals} from "./astra-coaching";
import {continueNegotiation} from "./astra-affirmative";
import {purchaseDetails,resumeQuote} from "./astra-brief-offer";
import type {Turn} from "./whatsapp-draft";
import { test } from "node:test";
import assert from "node:assert/strict";
import { planCart, orderConfirmation, type Cart } from "./astra-chat-cart";
import { photoCandidates, type Observation } from "./astra-visual-inquiry";
import { comparable, followQuantity, memoryRange, objection } from "./astra-sales-followup";
import { normalizeRequest } from "./astra-sales-context";
import { cartonRequest, shippingQuestion } from "./astra-commerce";
import type { Prisma } from "@prisma/client";

// Fully offline. Never call a messaging provider or a production database.
const moment=Date.now();
function turn(id:string,content:string,age:number,who:"BOT"|"CUSTOMER"|"AGENT"="CUSTOMER"):Turn{
  return {id,content,createdAt:new Date(moment-age),senderType:who,
    astraReply:who==="BOT",direction:who==="CUSTOMER"?"INBOUND":"OUTBOUND",status:"sent",messageType:"TEXT"};
}
test("Retoma una sola cotización tras un horario y combina cantidad y destino",()=>{
  const history=[turn("d","A Huánuco",0),turn("s","Con envío",1000),turn("q","Quiero tres",2000),
    turn("h","Atendemos hasta las 7",6000,"BOT"),turn("t","¿Qué horario tienen?",7000),
    turn("p","Tablet (O843) a S/ 419.00 por unidad. ¿Cuántas unidades deseas?",7200000,"BOT")];
  assert.deepEqual(resumeQuote(history,12,3),{code:"O843",quantity:3,destination:"Huánuco",fulfillment:"shipping"});
  assert.equal(resumeQuote(history,2,3),undefined);
  for(const text of ["sí","3","-3 unidades","ya pagué","confirmo","no quiero tres","3 cajas","3 o 4","quiero 3.5 unidades"])
    assert.equal(purchaseDetails([text]),undefined);
  for(const replace of [turn("t","Tengo otro producto",7000),turn("t","Ya pagué",7000),turn("t","Cambié de idea",7000)])
    assert.equal(resumeQuote([...history.slice(0,4),replace,history[5]],12,3),undefined);
  for(const replace of [turn("p",history[5].content,86400001,"BOT"),turn("p",history[5].content,8000,"AGENT"),
    turn("p",history[5].content+" Otro (O102) a S/ 60",8000,"BOT")])
    assert.equal(resumeQuote([...history.slice(0,5),replace],12,3),undefined);
});
test("Solo aprende el tipo de pregunta de una intervención atribuida",()=>{
  const turns=[turn("1","quiero comprar",3000),turn("2","¿Qué cantidad necesitas?",2000,"AGENT"),turn("3","tres unidades",1000)];
  assert.deepEqual(advisorSignals(turns,new Set(),"chat",moment),[]);
  const signals=advisorSignals(turns,new Set(["2"]),"chat",moment);
  assert.equal(signals[0].continued,true);
  assert.equal(signals[0].action,"cantidad");
  assert.doesNotMatch(JSON.stringify(signals),/necesitas|comprar|tres/);
  assert.equal(advisorSignals([turns[0],{...turns[1],astraReply:true},turns[2]],new Set(["2"]),"chat",moment).length,0);
});
const data = {
  code: "V123",
  name: "Foco ventilador de techo 30W",
  unitPrice: 59,
  wholesalePrice: 45,
  wholesaleMinQty: 3,
  stockUnits: 150,
  boxPrice: 500,
  unitsPerBox: 12,
};
const tx = {
  product: { findMany: async () => [data] },
  storeSettings: { findUnique: async () => ({ currencySymbol: "S/" }) },
} as unknown as Prisma.TransactionClient;
const code = "P-1234567890";
const context: Cart = { choices: ["V123"], asking: true };
test("Ofrece menos unidades solo al precio publicado y espera una decisión",async()=>{
  for(const stockUnits of [1,2]){
    const client={...tx,product:{findMany:async()=>[{...data,stockUnits}]}} as unknown as Prisma.TransactionClient;
    const answer=await planCart(client,"WHATSAPP","quiero tres",code,context);
    assert.equal(answer?.kind,"ask");
    assert.equal(answer.cart.webOrder,undefined);
    assert.equal(answer.cart.proposedQty,stockUnits);
    assert.match(answer.text,/59\.00/);
    assert.doesNotMatch(answer.text,/45\.00/);
    const yes=await continueNegotiation(client,"WHATSAPP","sí",code,answer.cart,answer.text);
    assert.equal(yes?.kind,"summary");
    assert.equal(yes.cart.webOrder?.subtotalCents,5900*stockUnits);
    const one=await continueNegotiation(client,"WHATSAPP","quiero uno",code,answer.cart,answer.text);
    assert.equal(one?.cart.webOrder?.subtotalCents,5900);
  }
});
test("Recalcula la tarifa publicada al cambiar la cantidad sin exceder el presupuesto",async()=>{
  for(const channel of ["WHATSAPP","MESSENGER"] as const){
    const limit={...context,budgetCents:14000};
    const high=await planCart(tx,channel,"quiero cuatro",code,limit);
    assert.equal(high?.kind,"ask");
    assert.match(high!.text,/presupuesto/);
    assert.equal(high?.cart.webOrder,undefined);
    const three=await planCart(tx,channel,"quiero tres",code,high?.cart);
    assert.equal(three?.cart.webOrder?.subtotalCents,13500);
    assert.equal(three?.kind,"summary");
  }
});
const quantities = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
const patterns = [
  "quiero #",
  "dame # cuanto seria",
  "cuánto me salen # unidades",
  "# unds",
  "necesito #",
  "me llevo #",
  "por #",
  "quisiera comprar #",
  "cuánto me costarían #",
  "si llevo #",
  "kiero # con enbio a Lima",
  "deseo # para recojo",
];
for (const channel of ["WHATSAPP", "MESSENGER"] as const) {
  for (const pattern of patterns) {
    test(channel + " · " + pattern + " · 12 cantidades", async () => {
      for (const n of quantities) {
        const q = pattern.replace("#", n);
        const a = await planCart(tx, channel, q, code, context);
        assert.equal(a?.kind, "summary", q);
        const o = a!.cart.webOrder!;
        assert.equal(o.items[0].quantity, +n, q);
        assert.equal(o.totalCents, +n * (+n < 3 ? 5900 : 4500), q);
        assert.equal(o.items[0].wholesale, +n >= 3, q);
        assert.equal(!!o.shippingPending, q.includes("enbio"), q);
        if (+n >= 3) assert.match(a!.text, /Ahorras/);
      }
    });
  }
  test(channel + " · retoma una oferta sin cobrar por una respuesta ambigua", async () => {
    const ask = await planCart(tx, channel, "este deseo", code, {}, ["V123"]);
    assert.equal(ask?.kind, "ask");
    const a = await planCart(tx, channel, "dame 4 cuanto seria", code, ask!.cart);
    assert.match(a!.text, /180\.00.*\nAhorras S\/ 56\.00/);
    const ship = await planCart(tx, channel, "enbio a Chiclayo", code, a!.cart);
    assert.match(ship!.text, /Chiclayo/);
    assert.equal(ship?.cart.webOrder?.items[0].quantity, 4);
    for (const m of [
      "sí",
      "ok",
      "ya",
      "listo",
      "gracias",
      "confimo mi pedido",
      "me interesa",
      "te aviso",
      "lo voy a pensar",
      "se pagó",
      "ya pague",
      "no confirmo",
      "cancelar",
    ]) {
      assert.equal(orderConfirmation(m), null);
      assert.notEqual((await planCart(tx, channel, m, code, ship!.cart))?.kind, "pay", m);
    }
    const pending = await planCart(tx, channel, "confirmo mi pedido", code, ship!.cart);
    assert.equal(pending?.cart.webOrder?.shippingPending, true);
    for (const hold of ["BT454", "CC06", "N2052"])
      assert.equal((await planCart(tx, channel, "precio " + hold, code))?.kind, "stop");
    assert.equal((await planCart(tx, channel, "2 cajas de V123", code))?.kind, "carton");
  });
}
test("No interpretar variantes, presupuestos, referencias ni rangos como unidades", () => {
  for (const q of [
    "opcion 2",
    "entre 3 y 4",
    "me interesa el N2546",
    "numero 3",
    "de 30w",
    "s/ 12.50",
    "no quiero 4",
  ])
    assert.equal(followQuantity(normalizeRequest(q)), undefined, q);
  assert.equal(followQuantity("cuanto me sale la docena"), 12);
  assert.equal(followQuantity("media docena"), 6);
  assert.ok(cartonRequest("precio x cajon"));
  assert.equal(cartonRequest("qué incluye la caja"), false);
  assert.equal(shippingQuestion("cuanto sale el envio a lima"), true);
  for (const q of ["muy caro", "está muy caro", "tienes algo más barato", "último precio", "hay descuento"])
    assert.ok(objection(normalizeRequest(q)), q);
  assert.equal(comparable("Ventilador de pared", "Ventilador de techo"), false);
  assert.equal(comparable("Foco ventilador de techo", "Foco ventilador 48W"), true);
  assert.equal(comparable("Parlante 4W", "Funda para parlante"), false);
});
test("Lectura de modelo impreso, potencia, ambigüedad y memoria incluida", () => {
  const input: Observation = {
    category: "other",
    noun: "ventilador de techo",
    model: "OP-LF30W-DM",
    sku: "",
    watts: [30],
  };
  const item = {
    ...data,
    id: "x",
    name: "FOCO VENTILADOR CON CONTROL 30W OPALUX",
    technicalSpecs: "- **Modelo:** OP-LF30W-DM",
  };
  const rows = [item] as unknown as Parameters<typeof photoCandidates>[1];
  assert.equal(photoCandidates(input, rows).length, 1);
  for (const other of [
    { sku: "X456" },
    { watts: [48] },
    { watts: [30, 48] },
    { model: "OP-LF30W" },
    { scene: "several" as const },
    { noun: "parlante" },
  ])
    assert.equal(photoCandidates({ ...input, ...other }, rows).length, 0);
  assert.equal(photoCandidates(input, [...rows, ...rows]).length, 0);
  const spec = "**Almacenamiento:** MicroSD de 8 a 256 GB\n**Incluye:** Cámara con cable";
  assert.deepEqual(memoryRange(spec), { min: 8, max: 256 });
  assert.equal(memoryRange(spec + " y memoria microSD"), undefined);
  assert.equal(memoryRange("Almacenamiento microSD de 8 a 256 GB"), undefined);
});

test("La mejora continua exige varias conversaciones y nunca reutiliza el texto de una asesora", () => {
  const pairs = ["1", "2", "3"].map((conversationId) => ({
    conversationId,
    channel: "WHATSAPP",
    question: "Kiero catálogo",
    answer: "¿Cuántas unidades necesitas? Soy asesora. Aplica S/ 9.99",
    next: "3 unidades",
  }));
  const repeated = measureSteps([...pairs.slice(0, 2), pairs[0], pairs[0]]);
  assert.equal(chooseStep(repeated, "catalogo", ["cantidad"]), undefined);
  const good = measureSteps(pairs);
  assert.equal(chooseStep(good, "catalogo", ["cantidad"]), stepText.cantidad);
  assert.equal(chooseStep(good, "catalogo", ["modelo"]), undefined);
  assert.doesNotMatch(JSON.stringify(good), /asesora|9\.99|Kiero/);
  assert.equal(
    measureSteps(pairs.map((p) => ({ ...p, answer: "Deposita en Yape, ¿cuántas unidades?" }))).length,
    0,
  );
});
