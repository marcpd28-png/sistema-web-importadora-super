import assert from "node:assert/strict";
import test from "node:test";
import { prepareDraft } from "./astra-decision";
import { channels, defaults } from "./astra-policy";
import { guidanceSources, type GuidanceSources } from "./astra-guidance";
import { mapAssistantProduct } from "./shop-assistant";
import { requests } from "./astra-requests";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import { factSheet, productSources } from "./astra-fact-sheet";
import { matchPublication, offerNotice, publicationIds } from "./astra-publication";
import { renderBundle } from "./astra-bundle";
import { reviewFacts } from "./super-bot";

function make(code: string, name: string, price: number, category = "Televisores", visible = true) {
  return {
    code,
    id: code,
    name,
    unitPrice: price,
    category,
    isVisible: visible,
    externalCode: null,
    description: null,
    technicalSpecs: null,
    slug: code,
    brand: null,
    stockUnits: 20,
    wholesaleMinQty: 3,
    wholesalePrice: price - 5,
    unitsPerBox: null,
    boxPrice: null,
    localImageUrl: null,
  };
}
const rows = [
  make("X345", "TELEVISOR 43 pulgadas", 800),
  make("X420", "32INCH SMART TV", 355),
  make("X003", "TV BOX 42", 45),
  make("X445", "TV 42", 200, "Televisores", false),
  make("K312", "CÁMARA PARA NIÑOS", 50, "infantil"),
  make("R234", "ROBOT INTELIGENTE ABC", 499, "Robots de compañía"),
  make("A212", "MINI ASPIRADORA PARA COCHE", 63, "Limpieza", false),
  make("A487", "ASPIRADORA DE CASA", 14, "Limpieza"),
  make("T012", "AIRE ACONDICIONADO 2 EN 1", 35, "Clima", false),
  make("T392", "AIRE ACONDICIONADO PORTÁTIL", 98, "Clima"),
];
const card = (r: (typeof rows)[number]) => mapAssistantProduct(r, "S/");
const guidance: GuidanceSources = {
  ...guidanceSources,
  identities: async () => rows,
  refresh: async (list) => list.flatMap((l) => rows.filter((r) => r.id === l.id && r.isVisible).map(card)),
  alternateRows: async (code) => (code === "AB-09" ? [rows[8]] : []),
  refs: async () => [],
};
const deps = { guidance, findFacts: reviewFacts, compose: async () => assert.fail("Do not delegate verified facts") };
for (const channel of channels) {
  const answer = async (...messages: string[]) => {
    const result = await prepareDraft(
      { channel, message: messages.at(-1)!, pending: messages.slice(0, -1), recentMessages: [] },
      deps,
      defaults,
    );
    assert.equal(result.status, 200);
    return result;
  };
  test(channel + " entrega el catálogo y mantiene el pedido y las otras preguntas", async () => {
    for (const parts of [["Hols", "Catálogo", "Por favor"], ["Tienen catálogo"], ["Catálogo y dónde queda la tienda?"]]) {
      const res = await answer(...parts);
      assert.equal(res.text.split(catalogPortalUrl).length, 2);
      assert.match(res.text, /Revisar selección.+Generar mi pedido.+Enviar pedido.+asesor.+mismo chat/);
      if (parts[0].includes("dónde")) assert.match(res.text, /Abancay/);
    }
    const robots = await answer("Buenos días", "Consulto por los robots con IA", "Me podría indicar catálogo");
    assert.match(robots.text, /R234/);
    assert.ok(robots.text.includes(catalogPortalUrl));
    const gift = await answer(
      "Tendrá su catálogo",
      "Para regalo para niñas?",
      "Tecnología para niños?",
      "Me pueden responder?",
    );
    assert.match(gift.text, /K312/);
    assert.ok(gift.text.includes(catalogPortalUrl));
  });
  test(channel + " distingue un modelo sin stock de una alternativa y conserva el presupuesto", async () => {
    const result = await answer("TV de 42 o 43 pulgadas con 400 soles");
    assert.match(result.text, /Dentro del presupuesto.*355\.00/);
    assert.match(result.text, /Fuera del presupuesto.*800\.00/);
    assert.doesNotMatch(result.text, /X445|X003|Total de productos/);
    assert.equal(renderBundle([card(rows[1])], result.evidence, defaults).status, 422);
    const product = await answer("Precio AB-09");
    assert.match(product.text, /AB-09 no está disponible/);
    assert.match(product.text, /Alternativa.*T392/);
    assert.doesNotMatch(product.text, /35\.00/);
    const dozen = await answer("Cuánto me sale la docena de mini aspiradora para automóvil");
    assert.match(dozen.text, /12 unidades/);
    assert.doesNotMatch(dozen.text, /A487|A212|S\//);
  });
}
test("las referencias revisadas exigen una sola coincidencia y no reactivan promociones vencidas", async () => {
  const url = "https://www.instagram.com/reel/Abc123/";
  const keys = publicationIds(url + "?utm_source=demo");
  const refs = [{ sourceUrl: url, code: "K312", productId: "K312", searchTerms: ["consola de caja verde"] }];
  assert.equal(matchPublication(refs, keys, "")?.code, "K312");
  assert.equal(matchPublication([...refs, { ...refs[0], code: "X445" }], keys, ""), undefined);
  assert.equal(matchPublication(refs, [], "Precio de consola de caja verde")?.code, "K312");
  assert.deepEqual(publicationIds("https://instagram.com.evil.invalid/reel/Abc123/"), []);
  assert.match(
    offerNotice({ start: "2026-11-01", end: "2026-11-14", minUnits: 3 }, Date.parse("2026-12-01")),
    /no está vigente/,
  );
  const result = await prepareDraft(
    { channel: "WEB", message: "[enlace]", publications: keys, recentMessages: [] },
    {
      ...deps,
      guidance: {
        ...guidance,
        refs: async () => [{ ...refs[0], file: "a.jpg", hash: "0".repeat(16), reviewedAt: "2026-12-01" }],
      },
    },
    defaults,
  );
  assert.equal(result.status, 200);
  assert.match(result.text, /K312.*50\.00/);
});
test("conserva la cantidad solicitada una vez recibida la etiqueta", () => {
  const res = requests(
    {
      channel: "WEB",
      message: "R234",
      recentMessages: [
        { role: "user", text: "¿A cuánto la docena?" },
        { role: "assistant", text: "¿Me pasas el código de la etiqueta?" },
      ],
    },
    defaults,
  );
  assert.equal(res?.lines[0].quantity, 12);
  assert.equal(res?.bulk, true);
});
test("el perfil privado y los documentos sin verificar quedan fuera de la ficha", () => {
  const base = {
    digitalProfile: { status: "BORRADOR", descriptionFull: "Batería no publicada", descriptionShort: null },
    documents: [{ url: "https://example.org/docs/test.pdf", type: "PDF" }],
  };
  const res = productSources(base);
  assert.ok(!res.published && !res.manual);
  const product = card(make("N701", "CAMARA 3 LENTES LT-P16", 150));
  assert.match(factSheet(product), /Modelo LT-P16.+\n.*3 LENTES/);
  const published = productSources({
    ...base,
    digitalProfile: { ...base.digitalProfile, status: "PUBLICADA", descriptionFull: "Cuerpo de metal" },
    documents: [{ url: "/uploads/documents/test.pdf", type: "PDF" }],
  });
  assert.match(factSheet({ ...product, ...published }), /test\.pdf\nCuerpo de metal/);
});
