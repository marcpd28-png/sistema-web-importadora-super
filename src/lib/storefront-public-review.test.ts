import assert from "node:assert/strict";
import test from "node:test";
import { REVIEWED_PUBLIC_CATEGORIES } from "./storefront-public-review";
import {
  categoryMatches, getStorefrontCategorySlug, STOREFRONT_CATEGORIES, STOREFRONT_FAMILIES,
} from "./storefront-taxonomy";

test("las referencias revisadas tienen una subcategoría pública y una familia válidas", () => {
  const families = new Set(STOREFRONT_FAMILIES.map(([key]) => key));
  assert.equal(families.size, STOREFRONT_FAMILIES.length);
  for (const [code, [model, slug]] of REVIEWED_PUBLIC_CATEGORIES) {
    const category = STOREFRONT_CATEGORIES.find(([key]) => key === slug);
    assert.ok(category && families.has(category[2]), code);
    assert.notEqual(slug, "otros", code);
    assert.ok(categoryMatches(slug, `familia-${category[2]}`), code);
    if (typeof model === "string") {
      assert.equal(getStorefrontCategorySlug({ code, name: model }), slug, code);
      assert.equal(getStorefrontCategorySlug({ code, name: `(REF) ${model}` }), slug, code);
    }
  }
});

test("el nombre comercial admite el formato del ERP y códigos con signos", () => {
  const cases = [
    ["(BT465)", "(BT465) BLUETOOTH POWERBEATS PRO 2", "audifonos"],
    ["(CB-S1C)CB190", "(OFERTA CABLE 100xs/100) M. SUPER (CB-S1C) CB190", "cables"],
    ["N2003", "(N1270) LED MATRIX PLANEL FLEXIBLE 16LEDS X 96LEDS 60X12CM (COD. N2003)", "iluminacion"],
    ["N2447", "(N2447) SQ MINI ROBOT INTELIGENTE EMO1", "robots-compania"],
    ["N2455", "(N2455) SQ ROBOT INTELIGENTE YAM-10-22", "robots-servicio"],
    ["CP618", "ECOFLOW DELTA PRO 3 4000wh + 4000w", "power-banks"],
    ["CP618", "(CP618) ECOFLOW DELTA PRO 3 (4000wh + 4000w) (EU) SERIE-A", "power-banks"],
    ["48/12/20TY99", "SQ BICIMOTO (MOTO ELECTRICA) TAIYO ROJO CH: EJEMPLO", "movilidad-electrica"],
    ["P00335-387", "(P00335) BICIMOTO (MOTO ELECTRICA) TDT147Z NEGRO SERIE-B", "movilidad-electrica"],
  ];
  for (const [code, name, slug] of cases) {
    assert.equal(getStorefrontCategorySlug({ code: code.toLowerCase(), name }), slug, code);
  }
  assert.ok(!categoryMatches("robots-servicio", "familia-hogar"));
});

test("si se reutiliza un código no se arrastra la clasificación anterior", () => {
  for (const code of ["CP618", "N2455", "N2447", "P00335-387", "(BT465)"]) {
    assert.equal(getStorefrontCategorySlug({ code, name: "CABLE HDMI" }), "cables", code);
  }
  assert.equal(getStorefrontCategorySlug({ code: "CP618", name: "EcoFlow Delta Pro 3 4000wh + 4000w EUROPA" }), "otros");
  assert.equal(getStorefrontCategorySlug({ code: "SIN-REVISION", name: "CARGADOR SUPER ROBOT" }), "cargadores");
});
