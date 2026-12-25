import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesProductQuery } from "./catalog-query";

const excluded = [
  ["tablet", { name: "Lapiz optico stylus PEN JD18-P POR ipad 002625", category: "Tablets" }],
  ["robots", { name: "(CR07) CARGADOR M. SUPER TIPO C 45W 6.5A ROBOT (CR7)" }],
  ["robots", { name: "CARGADOR PARA ROBOT LOONA", category: "ROBOTS" }],
  ["drones", { name: "BATERIA DRONE DJI NEO", category: "DRONES" }],
  ["drones", { name: "HELICES PARA DRONE DJI MINI" }],
  ["proyectores", { name: 'SQ PANTALLA ECRAN PARA PROYECTOR FS2 150"' }],
  ["proyectores", { name: "TRIPODE PROYECTOR", category: "PROYECTORES" }],
  ["alexas", { name: "AUDIFONO ECHO BUDS BLACK" }],
  ["alexas", { name: "ENCHUFE INTELIGENTE WIFI", technicalSpecs: "Compatible con Alexa y Google Home" }],
  ["consolas", { name: "PARLANTE JBL PARTYBOX 720", description: "Permite conectar consolas" }],
  ["consolas", { name: "MANDO PARA CONSOLA PS5" }],
  ["audifonos", { name: "ADAPTADOR DE AUDIFONO BLUETOOTH KZ-AZ09", category: "AURICULARES" }],
  ["audifonos", { name: "MINI TECLADO RGB", technicalSpecs: "No incluye audífonos" }],
  ["microfonos", { name: "AUDIFONO CON MICROFONO", category: "MICROFONOS" }],
  ["microfonos", { name: "PARLANTE CON MICROFONO" }],
  ["microfonos", { name: "TRIPODE PEDESTAL PARA MICROFONO" }],
  ["teclados", { name: "SOPORTE PARA TECLADO" }],
  ["mouse", { name: "PAD MOUSE", category: "MOUSE" }],
  ["monitores", { name: "SOPORTE PARA MONITOR" }],
  ["camaras", { name: "SMARTWATCH CON CAMARA" }],
  ["relojes", { name: "CORREA PARA RELOJ", category: "RELOJES" }],
  ["cargadores", { name: "SCOOTER ELECTRICO CON CARGADOR" }],
  ["memorias", { name: "TABLET ANDROID", technicalSpecs: "Memoria 64GB" }],
  ["routers", { name: "CABLE PARA ROUTER" }],
  ["impresoras", { name: "PAPEL PARA IMPRESORA" }],
  ["licuadoras", { name: "REPUESTO VASO LICUADORA" }],
  ["parlantes", { name: "MORRAL CON PARLANTE Y LUCES LED" }],
  ["tablets", { name: 'XIAOMI LCD WRITING TABLET 13.5"' }],
] as const;

for (const [query, product] of excluded) test(`${query}: excludes ${product.name}`, () => {
  assert.equal(matchesProductQuery(product, query), false);
});

const retained = [
  ["robots", "SQ MINI ROBOT INTELIGENTE Loona"],
  ["robots", "SQ CAMARA ROBOT FORCE TK01"],
  ["robots", "ROBOT INTELIGENTE CON CARGADOR"],
  ["cargador robot", "CARGADOR M. SUPER TIPO C 45W ROBOT"],
  ["cargador para robot", "CARGADOR PARA ROBOT LOONA"],
  ["dron", "DRONE DJI FLIP"],
  ["drones", "DRONE E88"],
  ["bateria drone", "BATERIA DRONE DJI NEO"],
  ["proyectores", "PROYECTOR HY700 PRO"],
  ["pantalla proyector", "PANTALLA ECRAN PARA PROYECTOR"],
  ["proyectores", "COMBO CINE PROYECTOR + ECRAN + TRIPODE"],
  ["alexas", "ALEXA ECHO DOT 5TA GENERACION"],
  ["consolas", "CONSOLA DE VIDEOJUEGO R36S"],
  ["audifonos", "AUDIFONO CON CABLE Y MICROFONO"],
  ["microfonos", "MICROFONO INALAMBRICO CON SOPORTE"],
  ["microfonos", "MICROFONO PARA CELULAR"],
  ["soporte microfono", "SOPORTE PARA MICROFONO"],
  ["mouse", "COMBO TECLADO + MOUSE"],
  ["memorias", "MEMORIA USB KINGSTON"],
  ["ventiladores", "SOPORTE CON VENTILADOR PARA LAPTOP"],
  ["ventiladores", "FOCO VENTILADOR CON CONTROL"],
  ["parlantes", "MICROFONO + PARLANTE KARAOKE"],
  ["licuadoras", "LICUADORA CON VASO DE VIDRIO"],
] as const;
for (const [query, name] of retained) test(`${query}: retains ${name}`, () => {
  assert.equal(matchesProductQuery({ name }, query), true);
});

test("el nombre compuesto foco cámara conserva el tipo de producto, incluso con la errata del chat", () => {
  for (const query of ["foco cámara", "Es focoo camara", "foco con cámara"]) {
    assert.equal(matchesProductQuery({ name: "(N190) FOCO CAMARA DE SEGURIDAD DOBLE LENTE" }, query), true);
    assert.equal(matchesProductQuery({ name: "CAMARA DE SEGURIDAD TIPO FOCO TREBOL" }, query), true);
    assert.equal(matchesProductQuery({ name: "SOPORTE PARA FOCO CAMARA" }, query), false);
    assert.equal(matchesProductQuery({ name: "FOCO LED", description: "compatible con cámara" }, query), false);
    assert.equal(matchesProductQuery({ name: "CAMARA WIFI", description: "foco led de iluminación" }, query), false);
  }
});
