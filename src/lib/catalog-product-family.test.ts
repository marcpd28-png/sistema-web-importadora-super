import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesCatalogProductFamily as matchesProductQuery } from "./catalog-product-family";

const excluded = [
  ["robots", { name: "(CR07) CARGADOR M. SUPER TIPO C 45W 6.5A ROBOT (CR7)" }],
  ["robots", { name: "CARGADOR PARA ROBOT LOONA", category: "ROBOTS" }],
  ["robots", { name: "KIT CARGADOR ROBOT + CABLE" }],
  ["drones", { name: "PACK BATERIA DRONE DJI NEO" }],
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
  ["microfonos", { name: "PARLANTE + 2 MICROFONOS K12" }],
  ["soportes", { name: "MICROFONO CON SOPORTE" }],
  ["correas", { name: "SMARTWATCH CON CORREA" }],
  ["baterias", { name: "HIDROLAVADORA 120V 2 BATERIAS", category: "BATERIAS" }],
  ["baterias", { name: "BALANZA DE PESO CORPORAL A PILAS" }],
  ["baterias", { name: "SOPLADOR DE AIRE 2 BATERIAS" }],
  ["juguetes", { name: "VIBRADOR JUGUETE SEX" }],
  ["juguetes", { name: "MINI INFLADOR", category: "JUGUETES NIÑOS" }],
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
  ["camaras", { name: "EZVIZ TOOL BOX", category: "CAMARA DE SEGURIDAD" }],
  ["teclados", { name: "MACBOOK NEO TECLADO ESPAÑOL" }],
  ["teclados", { name: "CONVERTIDOR DE TECLADO Y MOUSE" }],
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
  ["alexas", "PARLANTE ALEXA ECHO DOT"],
  ["monitores", "BLACKVIEW EXTENSOR SCREEN SCM8"],
  ["powerbank", "BATERIA PORTATIL INALAMBRICO"],
  ["afeitadoras", "MAQUINA DE AFEITAR KEMEI"],
  ["drones", "JUGUETE AVION DRONE S20"],
  ["baterias", "BATERIA JBL BATTERY 200"],
  ["juguetes", "JUGUETE PISTOLA DE AGUA"],
  ["juguetes", "KIT SOLAR 4 EN 1 PARA ARMAR"],
  ["juguetes", "HW AUTOS BASICOS AST C4982"],
  ["juguetes sexuales", "VIBRADOR JUGUETE SEX"],
] as const;
for (const [query, name] of retained) test(`${query}: retains ${name}`, () => {
  assert.equal(matchesProductQuery({ name }, query), true);
});

test("abbreviated camera and headphone names retain verified category identity", () => {
  assert.equal(matchesProductQuery({ name: "H1C FIJA EZVIZ BASE MAGNETICA", category: "CAMARA DE SEGURIDAD" }, "camaras"), true);
  assert.equal(matchesProductQuery({ name: "BLUETOOTH TRANSFORMERS PANTALLA LED", category: "AURICULARES" }, "audifonos"), true);
  assert.equal(matchesProductQuery({ name: "BLUETOOTH TRANSFORMERS PANTALLA LED", category: "AURICULARES" }, "monitores"), false);
});
