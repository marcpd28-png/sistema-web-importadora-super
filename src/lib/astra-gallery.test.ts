import test from "node:test";
import assert from "node:assert/strict";
import { galleryQuery, galleryRows, productGallery } from "./astra-gallery";
import { prepareDraft } from "./astra-decision";
import { channels, defaults, type Evidence } from "./astra-policy";
import { catalogPhotoCode, catalogPhotoUrls } from "./telegram-product-image";
import { mapAssistantProduct } from "./shop-assistant";
import type { CatalogIdentity } from "./catalog-query";

const item = (code: string, name: string, category = "Parlantes (Audio)"): CatalogIdentity =>
  ({ id: code, code, name, category, externalCode: null, brand: null, unitPrice: 100, stockUnits: 7, isVisible: true });
const speakers = [
  ...Array.from({ length: 41 }, (_, i) => item("A" + i, "PARLANTE JBL FLIP " + (i+1))),
  ...["AZUL", "NEGRO", "ROJO", "BLANCO"].map(color => item("O494-" + color, "JBL PARLANTE BOOMBOX 4 " + color)),
];
const inventory = [
  ...speakers,
  { ...speakers[0] },
  { ...item("X1", "JBL PARLANTE BOOMBOX 1"), stockUnits: 0 },
  { ...item("X2", "JBL PARLANTE BOOMBOX 2"), isVisible: false },
  { ...item("X3", "JBL PARLANTE BOOMBOX 3"), unitPrice: 0 },
  { ...item("B", "BATERÍA JBL PARA PARTYBOX", "Baterías"), description: "Compatible con JBL Boombox 4" },
  item("F", "FUNDA PARA JBL BOOMBOX 4", "Fundas"),
  item("C", "PARLANTE AIWA BOOMBOX 4"),
  item("D", "JBL AUDIFONO BLUETOOTH", "Audífonos"),
  item("K - AZUL", "TECLADO LOGITECH AZUL", "Teclados"),
  item("K/ROJO", "TECLADO LOGITECH ROJO", "Teclados"),
];
const refresh = async (rows: CatalogIdentity[]) => rows.map(r => {
  const record = { ...r, slug: "ficha", description: null, technicalSpecs: null, localImageUrl: "/uploads/products/item.webp",
    unitPrice: 99, wholesaleMinQty: 3, wholesalePrice: null, boxPrice: null, unitsPerBox: null };
  return { ...mapAssistantProduct(record, "S/"), catalogPhotos: catalogPhotoUrls(r.code, record) };
});
const lookup = (message:string) => productGallery(message, async () => inventory, refresh);

test("every channel prepares the full verified gallery and honors an explicit model, generation and color", async () => {
  for (const channel of channels) {
    for (const [message, expected] of Object.entries({
      "¿Tiene parlantes JBL?": 45, "mándame todas las fotos de parlantes JBL": 45,
      "JBL bomboxs": 4, "JBL boombox4": 4, "JBL boom box 4 azul": 1,
      "¿Tienen teclados Logitech?": 2, "O494": 4, "O494-ROJO": 1, "jbl bomboxs 1": 0,
    })) {
      const draft = await prepareDraft({ message, channel, recentMessages: [] }, {
        findFacts: async input => {
          assert.equal(input.allProductPhotos, true);
          const facts = await lookup(input.message);
          assert.ok(facts, message);
          return facts;
        },
        compose: async () => assert.fail("no model should invent gallery captions"),
      }, { ...defaults, corrections: false });
      assert.equal(draft.status, 200);
      assert.ok(draft.text.length <= 600);
      assert.equal(draft.evidence.products.length, expected, message);
      if (expected === 0) assert.match(draft.text, /no tengo el JBL Boombox 1/);
      assert.equal(new Set(draft.evidence.products.map(p => p.photo)).size, expected);
      for (const p of draft.evidence.products) {
        assert.equal(catalogPhotoCode(p.photo), p.code);
        assert.equal(p.price, "S/ 99.00");
        if (expected === 4) assert.ok(p.code.startsWith("O494-"));
      }
    }
  }
});

test("non-shopping questions and missing details do not trigger a gallery", async () => {
  for (const q of ["el azul", "la de la derecha", "¿ya llegó mi pedido?", "Ya pagué por el JBL", "¿Hacen envíos?", "¿Cuánto cuesta?", "hola", "fotos", "no quiero parlantes", "¿JBL por mayor?"]) {
    assert.equal(await lookup(q), undefined, q);
  }
});

test("multiple local photos remain tied to the same SKU, excluding URLs, generic media and traversals", () => {
  const code = "48/12/20TY99";
  const urls = catalogPhotoUrls(code, { localImageUrl: "/uploads/products/a.webp",
    media: ["a.webp", "b.jpeg", "c.png", "../unsafe.jpg"].map(file => ({ type: "IMAGE", url: "/uploads/products/" + file }))
      .concat([{ type: "IMAGE", url: "https://example.org/p.jpg" }, { type: "VIDEO", url: "/uploads/products/x.jpg" }]) });
  assert.equal(urls.length, 3);
  urls.forEach(url => assert.equal(catalogPhotoCode(url), code));
  for (const bad of [urls[0] + "?download", urls[0] + "/b.jpg", urls[0].replace("a.webp","%2e%2e%2fb.jpg"), "/api/catalogo/fotos/ff/a.webp"]) {
    assert.equal(catalogPhotoCode(bad), null);
  }
});

const fan = (code: string, name: string, unitPrice: number) =>
  ({ ...item(code, name, "Ventiladores y climatización"), unitPrice });
const fans = [
  fan("V1", "Ventilador de mano blanco", 15),
  fan("V2", "Ventilador para carro", 20),
  fan("V3", "Ventilador de mesa", 59),
  fan("V4", "Ventilador desktop fan", 29),
  fan("V5", "Ventilador torre", 72),
  fan("V6", "Ventilador industrial", 289),
  fan("V7", "Ventilador para carro negro", 24),
  fan("C1", "Soporte con ventilador para laptop", 5),
  item("C2", "Cooler para laptop", "Bases refrigerantes"),
  item("C3", "Cooler para celular", "Accesorios para celular"),
  fan("C4", "Calefactor con ventilador", 9),
  fan("C5", "Foco tipo ventilador", 9),
  fan("C6", "Batería para ventilador", 9),
  fan("C7", "Fan heater", 4),
  { ...fan("C8", "Ventilador de torre", 1), stockUnits: 0 },
  { ...fan("C9", "Ventilador de mano", 2), isVisible: false },
];
const live = async (rows: CatalogIdentity[]) => (await refresh(rows)).map((c, i) => ({
  ...c, unitPriceValue: Number(rows[i].unitPrice), unitPrice: "S/ " + Number(rows[i].unitPrice).toFixed(2),
  catalogPhotos: catalogPhotoUrls(c.code, { localImageUrl: "/uploads/products/a.jpg",
    media: [{ type: "IMAGE", url: "/uploads/products/b.jpg" }] }),
}));

test("all sales channels draft a priced overview and every view without compatible accessories or inactive stock", async () => {
  for (const channel of channels) {
    const draft = await prepareDraft({ message: "Hola, ¿tiene ventiladores disponibles?", channel, recentMessages: [] }, {
      findFacts: async ({ message }) => (await productGallery(message, async () => fans, live))!,
      compose: async () => assert.fail("prices must come from the refreshed cards"),
    }, { ...defaults, corrections: false, products: 1 });
    assert.equal(draft.status, 200);
    assert.ok(draft.evidence.gallerySummary);
    assert.match(draft.text, /ventiladores desde S\/ 15\./);
    assert.match(draft.text, /De escritorio desde S\/ 29/);
    assert.match(draft.text, /Industriales desde S\/ 289/);
    assert.deepEqual(draft.evidence.products.map(p => p.code), fans.slice(0, 7).map(p => p.code));
    const items: Evidence["products"] = draft.evidence.products;
    assert.equal(items.flatMap(p => [p.photo, ...(p.extraPhotos ?? [])]).length, 14);
    assert.ok(items.every(p => !p.caption?.includes("¿")));
  }
});

test("use and colour can narrow a previous request, or the buyer can change departments", async () => {
  const run = async (message: string, history: string[] = ["¿Tienen ventiladores?"]) =>
    (await productGallery(message, async () => [...fans, ...inventory], live,
      history.map(text => ({ role: "user", text }))))?.products?.map(p => p.code);
  assert.deepEqual(await run("para laptop"), ["C1", "C2"]);
  assert.deepEqual(await run("para el carro"), ["V2", "V7"]);
  assert.deepEqual(await run("el negro", ["ventiladores", "para carro"]), ["V7"]);
  assert.deepEqual(await run("de escritorio"), ["V3", "V4"]);
  assert.deepEqual(await run("para oficina"), ["V3", "V4", "V5"]);
  assert.deepEqual(await run("para uso personal"), ["V1"]);
  assert.deepEqual(await run("¿y teclados Logitech azules?"), ["K - AZUL"]);
  assert.equal(await run("ventiladores de pie"), undefined);
  assert.deepEqual(await run("JBL boombox 4 red"), ["O494-ROJO"]);
});

test("new departments come from the catalogue and an accessory never establishes device identity", async () => {
  const records = [...Array.from({ length: 18 }, (_, i) => item("Q" + i, "Equipo Q" + i, "Climatizadores evaporativos")),
    item("E1", "Cable para climatizador", "Cables"), item("E2", "Funda para climatizador", "Fundas")];
  assert.equal(galleryRows(galleryQuery("¿Tienen climatizadores evaporativos?")!, records).length, 18);
  assert.equal(galleryRows("climatizador", records.slice(18)).length, 0);
  const result = await productGallery("¿Tienen ventiladores?", async () => fans.slice(7), live);
  assert.equal(result?.products, undefined);
  assert.equal(result?.meta?.intent, "product_clarification");
});

test("a one-sol catalogue price stays visible for review without advertising it as a category minimum", async () => {
  const items = [fan("(V 1)", "Ventilador de mesa", 1), fan("V2", "Ventilador de mano", 15), fan("V3", "Mini ventilador", 0.07)];
  const result = await prepareDraft({ message: "ventiladores", channel: "WEB", recentMessages: [] }, {
    findFacts: async () => (await productGallery("ventiladores", async () => items, async rows => {
      const cards = await live(rows);
      return [{ ...cards[0], catalogPhotos: [], telegramImageUrl: null }, cards[1], cards[2]];
    }))!,
    compose: async () => assert.fail(),
  }, defaults);
  assert.equal(result.status, 200);
  assert.doesNotMatch(result.text, /S\/ (?:1\b|0\.07)/);
  assert.equal(result.evidence.products[0].price, "S/ 1.00");
  assert.equal(result.evidence.products[0].photo, null);
  assert.ok(result.evidence.products[1].photo);
});
