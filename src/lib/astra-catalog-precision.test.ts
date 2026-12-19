import assert from "node:assert/strict";
import test from "node:test";
import { channels, defaults, type AstraChannel } from "./astra-policy";
import { matchesVariant } from "./astra-gallery-filter";
import { productGallery } from "./astra-gallery";
import { requests } from "./astra-requests";
import { guidanceSources } from "./astra-guidance";
import { prepareDraft } from "./astra-decision";
import { reviewFacts } from "./super-bot";
import { resolveSales } from "./astra-sales-resolution";
import { briefInquiry, briefOptions, briefText, offerReply } from "./astra-brief-offer";
import { questionFocus, detailById } from "./astra-question";
import { mapAssistantProduct } from "./shop-assistant";
import type { Turn } from "./whatsapp-draft";

function row(code: string, name: string, stockUnits = 7) {
  return {
    id: code, code, name, slug: code, category: name.includes("robot") ? "Robots de compañía" : "Hogar",
    unitPrice: 90, wholesalePrice: 75, wholesaleMinQty: 3, unitsPerBox: null, boxPrice: null,
    brand: null, description: null, technicalSpecs: null, externalCode: null,
    stockUnits, isVisible: stockUnits > 0, localImageUrl: null,
  };
}
const rows = [
  row("R10", "Mini robot inteligente Looi"),
  { ...row("R11", "Mini robot inteligente Loona"), stockUnits: 1 },
  row("R12", "Mini robot inteligente Eilik", 0),
  row("R13", "Mini robot inteligente EMO2"),
  row("R14", "Mini robot inteligente Ebo Se"),
  row("R15", "Mini robot inteligente YAM-10-22"),
  row("B10", "Linterna BS-L3976"),
  row("P10", "SQ Tela para projector 120 pulgadas HYPRO1726"),
  row("P11", "Proyector 150 pulgadas"),
  row("P12", "Tela para proyector 150 pulgadas", 0),
  row("V10", 'Ventilador Chen 16" con botones'),
  row("V11", "Ventilador industrial de 18”"),
  row("V12", "Ventilador USB 18W"),
  row("V13", "Soporte para laptop con ventilador 18 pulgadas"),
  row("V14", "Ventilador de 16.5 pulgadas"),
  row("P00333-422", "Bicimoto azul"),
  { ...row("RGLO-0130", "Artículo de regalo"), unitPrice: 0.07 },
];
function answer(channel: AstraChannel, ...messages: string[]) {
  const turns = messages.reverse().map((content, i): Turn => ({
    id: String(i), content, messageType: "TEXT", senderType: "CUSTOMER", direction: "INBOUND",
    createdAt: new Date(Date.now() - 8000 - i * 1000), status: "sent",
  }));
  return resolveSales(channel, "test", turns, defaults, {
    identities: async () => rows,
    currentOptions: async records => records.map(r => mapAssistantProduct(rows.find(p => p.id === r.id)!, "S/")),
    observePhoto: async () => assert.fail("Consulta de texto"),
  });
}

for (const channel of channels) {
  test(channel + " mantiene el modelo al cotizar cantidades y al responder varias preguntas", async () => {
    const deps = {
      findFacts: reviewFacts, compose: async () => assert.fail("La cotización debe ser verificable"),
      guidance: { ...guidanceSources, identities: async () => rows,
        refresh: async (items: {id?: string}[]) => items.map(item => mapAssistantProduct(rows.find(r => r.id === item.id)!, "S/")),
      },
    };
    const quote = (message: string) => prepareDraft({ channel, recentMessages: [], message }, deps, defaults);
    const limited = await quote("robot inteligente Loona 3 unidades");
    assert.match(limited.text ?? "", /Loona.*No hay 3/);
    assert.doesNotMatch(limited.text ?? "", /Looi/);
    const multi = await quote("precio del robot inteligente Eilik y dirección");
    assert.match(multi.text ?? "", /Eilik/i);
    assert.match(multi.text ?? "", /Abancay/);
    assert.doesNotMatch(multi.text ?? "", /R10|R11|R13/);
    const unknown = await quote("Precio del robot inteligente Zorix");
    assert.doesNotMatch(unknown.text ?? "", /S\//);
    assert.match(unknown.text ?? "", /foto|código/);
    const accessory = await quote("Quiero una funda para el robot inteligente Loona");
    assert.doesNotMatch(accessory.text ?? "", /S\//);
    const gift = await quote("Precio de RGLO-0130");
    assert.doesNotMatch(gift.text ?? "", /agotado|no está disponible|S\//);
    assert.match(gift.text ?? "", /verificar/);
  });
  test(channel + " distingue los modelos antes de recomendar la familia", async () => {
    const missing = await answer(channel, "Buenos días disculpe me podría decir el precio del robot inteligente EILIK");
    assert.match(missing?.text ?? "", /Eilik.*agotado/);
    assert.doesNotMatch(missing!.text, /S\/|Looi|EMO/);
    const splitCode = await answer(channel, "Precio de P00333-422");
    assert.deepEqual(splitCode?.evidence.products.map(p => p.code), ["P00333-422"]);
    assert.equal(await answer(channel, "Mi celular es 999 999 999"), undefined);
    for (const [model, code] of [["Loona", "R11"], ["EMO2", "R13"], ["Ebo Se", "R14"], ["YAM-10-22", "R15"]]) {
      const reply = await answer(channel, "Precio del robot inteligente", model);
      assert.deepEqual(reply?.evidence.products.map(p => p.code), [code]);
    }
  });
  test(channel + " conserva producto y medidas aunque el saludo esté abreviado", async () => {
    const msg = 'Bs días, cual es el precio de la tela para proyector de 120" o 150"';
    const reply = await answer(channel, msg);
    assert.deepEqual(reply?.evidence.products.map(p => p.code), ["P10"]);
    assert.match(reply!.text, /150 pulgadas no tengo disponibilidad confirmada/);
    const fans = await answer(channel, "Hay ventiladores de 16 o 18 pulgadas");
    assert.deepEqual(fans?.evidence.products.map(p => p.code), ["V10", "V11"]);
    const brand = await answer(channel, "Ventilador Chen de 18 pulgadas cuánto es el precio");
    assert.match(brand?.text ?? "", /18 pulgadas no tengo disponibilidad confirmada/);
    assert.match(brand!.text, /alternativa/i);
    assert.deepEqual(brand!.evidence.products.map(p => p.code), ["V10"]);
  });
}

test("El saludo no crea una segunda cotización y se conserva BS en los modelos", () => {
  const lines = (message: string) => requests({ channel: "WEB", recentMessages: [], message }, defaults)?.lines ?? [];
  assert.ok(!lines("Bs días, precio de un televisor").some(line => /bs/i.test(line.query)));
  assert.ok(lines("Bs días, precio de 3 unidades del BS-1234").some(line => line.code === "BS-1234"));
});
test("Conserva los dos colores de un código con barra", () => {
  const mouse = row("O938-GRIS/BLANCO", "Mouse gamer");
  assert.ok(matchesVariant("precio de O938-GRIS/BLANCO", mouse));
  assert.ok(!matchesVariant("O938-GRIS/NEGRO", mouse));
  assert.ok(!matchesVariant("O938-GRIS/BLANCO", row("O938-GRIS", "Mouse")));
});

test("Un código completo tiene prioridad sobre palabras comunes, colores y códigos sin puntuación", async () => {
  const codes = ["BT454.", "BT454", "TF-D31-1", "O429-LIGHT GOLD", "N53-S", "SU-AU10", "101-16", "05703", "O 926"];
  const inventory = codes.map(code => row(code, "Artículo " + code));
  const get = (message: string) => productGallery(message, async () => inventory, async records =>
    records.map(r => mapAssistantProduct(inventory.find(p => p.id === r.id)!, "S/")));
  for (const code of codes) {
    const answer = await get("Precio de " + code.toLowerCase());
    assert.deepEqual(answer?.products?.map(r => r.code), [code], code);
  }
  assert.ok(!(await get("hasta 1147 soles"))?.products?.length);
  assert.ok(!(await get("ya pagué por BT454"))?.products?.length);
  assert.ok(!(await get("05703"))?.products?.length);
});
test("Una medida no anula restricciones ni preguntas pendientes", async () => {
  for (const msg of ["Ya pagué el ventilador de 18 pulgadas", "Ventilador de 18 pulgadas y envío",
    "Ventilador de 18 pulgadas con 50 soles", "Ventilador de 16.5 pulgadas", "Quiero 3 ventiladores de 18 pulgadas",
    "Necesito una funda para el robot inteligente Loona", "Robot inteligente Loona y Eilik"]) {
    assert.equal(await answer("MESSENGER", msg), undefined, msg);
  }
});

const shortRows = [
  { ...row("T12", "Foco luz LED ventilador de techo", 3), unitPrice: 49 },
  { ...row("T13", "Ventilador de torre"), unitPrice: 72 },
  { ...row("T14", "Ventilador de mesa"), unitPrice: 18 },
  row("T15", "Ventilador de pared", 0),
  row("T16", "Reloj de pared"),
  row("T17", "Soporte de pared para ventilador"),
  row("T18", "Foco con forma de ventilador de techo"),
  row("A10", "Audífono Bluetooth duplicado"),
  row("A11", "Audífono Bluetooth de vincha"),
  row("A12", "Audífono Bluetooth con pantalla"),
  row("A13", "Audífono con cable"),
  row("P21", "Parlante con micrófono K12"),
  row("P22", "Micrófono para parlante"),
];

test("El montaje verificado permite encontrar un ventilador aunque no esté en el título", () => {
  const item = { ...row("FA10", "Ventilador industrial de 18 pulgadas con 5 aspas"),
    technicalSpecs: "- **Montaje:** Pared, mesa y pedestal\n- **Potencia:** 160 W" };
  const request = briefInquiry("ventiladores de pared")!;
  const result = briefOptions(request, [...shortRows, item], 2)!;
  assert.deepEqual(result.items.map(r => r.code), ["FA10"]);
  assert.match(briefText(result.offer, [mapAssistantProduct(item, "S/")])!, /Montaje en pared.*\n.*FA10/);
  for (const spec of ["No apto para pared", "Montaje: mesa", "Montaje: pared sin confirmar",
    "Incluye: base para pared", "Montaje: pared\nMontaje: no apto para pared"]) {
    const edited = { ...item, technicalSpecs: spec };
    assert.equal(briefText(result.offer, [mapAssistantProduct(edited, "S/")]), undefined);
    assert.ok(!briefOptions(request, [...shortRows, edited], 2)?.items.some(r => r.code === item.code));
  }
});

test("El control remoto y el montaje se verifican juntos incluso si cambia la ficha", () => {
  const data = "- **Montaje:** Techo\n- **Control:** Control remoto";
  const fan = { ...row("FA62", "Mini ventilador con luz"), technicalSpecs: data };
  const request = briefInquiry("ventilador de techo con control")!;
  const choice = briefOptions(request, [...shortRows, fan], 2)!;
  assert.deepEqual(choice.items.map(x => x.code), ["FA62"]);
  const card = mapAssistantProduct(fan, "S/");
  assert.match(briefText(choice.offer, [card])!, /Montaje en techo · Control remoto/);
  for (const spec of ["Control: sin control remoto", "Control: control remoto opcional",
    "Control: control remoto\nControl: manual", "Accesorios: control remoto"]) {
    const edited = { ...fan, technicalSpecs: "Montaje: Techo\n" + spec };
    assert.equal(briefText(choice.offer, [mapAssistantProduct(edited, "S/")]), undefined);
    assert.ok(!briefOptions(request, [...shortRows, edited], 2)?.items.some(x => x.code === fan.code));
  }
});

test("Responde con el campo exacto de la ficha y descarta valores contradictorios", async () => {
  const card = mapAssistantProduct({ ...row("FA62", "Ventilador"), technicalSpecs:
    "- **Velocidad:** 3 velocidades\n- **Potencia declarada:** 50 W\n- **Autonomía máxima:** Hasta 6 h" }, "S/");
  const offline = async () => new Response(null, { status: 503 });
  for (const [question, expected] of [["¿Cuántas velocidades tiene?", "3 velocidades"], ["¿Qué potencia tiene?", "50 W"],
    ["¿Cuánto dura la batería?", "Hasta 6 h"]]) {
    const focus = await questionFocus(card, question, [], offline);
    assert.ok(detailById(card, focus?.detail)?.includes(expected));
    assert.equal(detailById({ ...card, technicalSpecs: null }, focus?.detail), undefined);
  }
  const other = { ...card, technicalSpecs: card.technicalSpecs + "\nVelocidad: 5 velocidades" };
  assert.equal((await questionFocus(other, "¿Cuántas velocidades tiene?", [], offline))?.detail, undefined);
});

test("Una pregunta técnica breve exige una sola ficha publicada y un campo comprobable al enviar", () => {
  const fan = { ...row("FA62", "Ventilador de techo"), technicalSpecs: "- **Velocidad:** 3 velocidades" };
  const card = { ...mapAssistantProduct(fan, "S/"), published: "Ventilador de techo",
    specifications: [{name:"Velocidad", value:"3 velocidades"}] };
  const previous = briefText({query:"ventilador"}, [card])!;
  const fromHistory = (q: string, text = previous) => offerReply(q, [
    { content: q, createdAt:new Date() }, { content:text, createdAt:new Date(), astraReply:true, direction:"OUTBOUND" },
  ] as Turn[], 3);
  const choice = fromHistory("cuantas velocidades tiene")!;
  assert.deepEqual(choice, {code:"FA62", fact:"speed"});
  assert.deepEqual(fromHistory("cuantas velocidades tiene el fa62"), choice);
  assert.equal(fromHistory("cuantas velocidades tiene y consume poco"), undefined);
  assert.equal(fromHistory("cuantas velocidades tiene", "FA62"), undefined);
  const request = {query:choice.code, fact:choice.fact};
  assert.match(briefText(request, [card])!, /Tiene 3 velocidades.*\n.*FA62.*\n¿Cuántas unidades/);
  for (const change of [{published:null}, {stockUnits:0}, {unitPriceValue:1}, {technicalSpecs:"Velocidad: 5 velocidades"},
    {specifications:[...card.specifications,...card.specifications]}]) assert.equal(briefText(request,[{...card,...change}]),undefined);
  assert.equal(briefText(request,[card,card]),undefined);
});

function shortSale(channel: AstraChannel, q: string, bot = "", previous = "", age = 1000) {
  const turns = [q, bot, previous].filter(Boolean).map((content, i): Turn => ({
    id: String(i), content, messageType: "TEXT", senderType: i === 1 ? "AGENT" : "CUSTOMER",
    astraReply: i === 1, direction: i === 1 ? "OUTBOUND" : "INBOUND", status: "sent",
    createdAt: new Date(Date.now() - i * age),
  }));
  return resolveSales(channel, "test", turns, defaults, {
    identities: async () => shortRows,
    currentOptions: async records => records.map(r => mapAssistantProduct(shortRows.find(p => p.id === r.id)!, "S/")),
    observePhoto: async () => assert.fail("Solo texto"),
  });
}
for (const channel of channels) {
  test(channel + " busca por uso y distingue montaje en pared, en techo y alternativas sin pedir códigos", async () => {
    const wall = await shortSale(channel, "Hola, tienen ventiladores de pared?");
    assert.match(wall?.text ?? "", /No tengo confirmado.*pared.*\nComo alternativa.*torre/);
    assert.deepEqual(wall?.evidence.products.map(p => p.code), ["T13"]);
    assert.doesNotMatch(wall!.text, /foto|código|modelo exacto|reloj/i);
    const both = await shortSale(channel, "ventilador de pared o de techo");
    assert.deepEqual(both?.evidence.products.map(p => p.code), ["T12"]);
    assert.match(both!.text, /pared.*\nFoco ventilador de techo.*49\.00/);
    const cheap = await shortSale(channel, "ventilador para la pared hasta S/ 50");
    assert.deepEqual(cheap?.evidence.products.map(p => p.code), ["T14"]);
    const unknown = await shortSale(channel, "de pared");
    assert.match(unknown?.text ?? "", /Qué producto/);
    assert.equal(unknown!.evidence.products.length, 0);
    const stock = [...shortRows, row("T19", "Ventilador de pared")];
    assert.deepEqual(briefOptions(briefInquiry("ventiladores de pared")!, stock, 2)?.items.map(i => i.code), ["T19"]);
  });

  test(channel + " recuerda el uso y calcula la cantidad solo después de una oferta de Astra", async () => {
    const start = await shortSale(channel, "algo para el calor");
    assert.deepEqual(start?.evidence.products.map(p => p.code), ["T14", "T13"]);
    const second = await shortSale(channel, "el segundo", start!.text, "algo para el calor");
    assert.deepEqual(second?.evidence.products.map(p => p.code), ["T13"]);
    const ceiling = await shortSale(channel, "de techo", start!.text, "algo para el calor");
    assert.deepEqual(ceiling?.evidence.products.map(p => p.code), ["T12"]);
    const two = await shortSale(channel, "2", ceiling!.text, "de techo");
    assert.match(two?.text ?? "", /Total S\/ 98\.00.*\n.*envío o recojo/);
    const extra = await shortSale(channel, "quiero cuatro", ceiling!.text, "de techo");
    assert.match(extra?.text ?? "", /Solo quedan 3/);
    assert.doesNotMatch(extra!.text, /Total/);
    assert.equal(await shortSale(channel, "2", ceiling!.text, "de techo", 30 * 60_000), undefined);
    assert.equal(await shortSale(channel, "ya pagué", ceiling!.text), undefined);
    assert.equal(await shortSale(channel, "ventilador de techo sin luz"), undefined);
  });

  test(channel + " cotiza hasta dos coincidencias con una sola pregunta para avanzar", async () => {
    const audio = await shortSale(channel, "tienen audífonos inalámbricos");
    assert.deepEqual(audio?.evidence.products.map(p => p.code), ["A11", "A12"]);
    assert.equal(audio!.text.match(/\?/g)?.length, 1);
    assert.ok(audio!.text.length < 190);
    const speaker = await shortSale(channel, "parlantes con micrófono");
    assert.deepEqual(speaker?.evidence.products.map(p => p.code), ["P21"]);
  });
}
