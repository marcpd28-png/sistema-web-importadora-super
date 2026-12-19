import assert from "node:assert/strict";
import test from "node:test";
import { getStorefrontCategorySlug, categoryMatches, STOREFRONT_CATEGORIES } from "./storefront-taxonomy";
import { isBlockedPublicProductCode } from "./public-product-blocklist";

const cases = [
  ["P02", "(P02) PARLANTE KAPERH 6.5 PULGADAS CON MICROFONO PARTYBOOM ENCOR", "parlantes"],
  ["O1104", "(O1104) CAMARA PARA P/EXTERIOR PTZ A BATERIA 2K C/PANEL SOLAR NEXXT NHC-OP20S", "camaras-seguridad"],
  ["L241", "(L241) TERMO CON DISEÑO Y JUEGO DE DOS TAZAS VACUUM 430069", "cocina"],
  ["N1213", "(N1213) SOPORTE DE TABLET MY-7671", "accesorios-tablets"],
  ["N1576", "(N1576) LAMPARA DE UÑAS HJ1826", "cuidado-personal"],
  ["N882", "(N882) CORREA SMARTWACH CON PIEDRITAS (A10)", "correas"],
  ["O1065", "(O1065) HONOR CHOICE WATCH 2 PRO BLACK", "smartwatches"],
  ["N2369", "(N2369) RELOJ DIGITAL JH4622", "relojes-convencionales"],
  ["RGLO-VEST", "(RGLO-VEST) EZVIZ INSTALLER VEST", "ropa"],
  ["N002-1", "(N002-1) ACCESORIOS VARIOS EN OFERTA (SIN GARANTIA)", "lotes-oferta"],
  ["CP587", "(CP587) ESTACION DE CARGA YY-203 SANCI", "power-banks"],
  ["N1067", "(N1067) ADAPTADOR CAJA VERDE Z20 ULTRA (T9B) (HDMI)", "tv-box"],
];
for (const [code, name, category] of cases) test(`producto principal revisado: ${code}`, () => {
  assert.equal(getStorefrontCategorySlug({ code, name, category: "NOVEDADES" }), category);
});

test("una corrección no se aplica si cambia la identidad del producto", () => {
  assert.equal(getStorefrontCategorySlug({ code: "N1067", name: "CABLE HDMI 3 METROS" }), "cables");
});
test("las categorías nuevas se encuentran por su familia y no duplican slugs", () => {
  assert.ok(categoryMatches("lavanderia", "familia-hogar"));
  assert.ok(categoryMatches("lotes-oferta", "familia-combos-ofertas"));
  assert.ok(categoryMatches("relojes-convencionales", "familia-relojes"));
  assert.equal(new Set(STOREFRONT_CATEGORIES.map(c => c[0])).size, STOREFRONT_CATEGORIES.length);
});
test("la comisión queda fuera de productos públicos, sin bloquear productos ordinarios", () => {
  assert.ok(isBlockedPublicProductCode(" comision "));
  assert.ok(!isBlockedPublicProductCode("N002-1"));
});
