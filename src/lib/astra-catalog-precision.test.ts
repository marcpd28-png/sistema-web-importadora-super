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
