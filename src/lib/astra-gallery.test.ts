import test from "node:test";
import assert from "node:assert/strict";
import { productGallery } from "./astra-gallery";
import { prepareDraft } from "./astra-decision";
import { channels, defaults } from "./astra-policy";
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
