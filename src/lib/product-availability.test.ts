import assert from "node:assert/strict";
import test from "node:test";
import { assessProductAvailability } from "./product-availability";
import { matchesProductQuery, type CatalogIdentity } from "./catalog-query";

function row(id: string, name: string, stockUnits = 0, isVisible = false): CatalogIdentity {
  return { id, name, code: id, externalCode: null, brand: null, category: "Hogar", description: null,
    technicalSpecs: null, isVisible, stockUnits, unitPrice: 19 };
}
const stock = [
  row("r1", "Raqueta eléctrica antimosquitos"),
  row("r2", "Raqueta exterminadora recargable para insectos"),
  row("l1", "Lámpara repelente para mosquito", 10, true),
  row("l2", "Lámpara mata mosquitos", 0, true),
  row("l3", "Foco matamosquito", 20, false),
  { ...row("l4", "Lámpara mata zancudos", 20, true), unitPrice: 0 },
  row("sport", "Raquetas de bádminton", 30, true),
  row("light", "Lámpara de mesa", 30, true),
  row("cable", "Cable para lámpara repelente para mosquito", 30, true),
];

test("consulta el catálogo completo, conserva agotados y ofrece solo alternativas vendibles", () => {
  for (const query of ["raqueta electrica", "raquetes electricas mata sancudos", "raqueta para zancudos", "raqueta matamosquitos"]) {
    const evidence = assessProductAvailability(query, stock)!;
    assert.equal(evidence.kind, "out-of-stock", query);
    assert.deepEqual(evidence.alternativeIds, ["l1"], query);
    assert.match(evidence.label, /raquetas eléctricas matamosquitos/);
  }
});

test("una raqueta recargable para insectos satisface la búsqueda eléctrica sin mezclar deportes", () => {
  assert.equal(matchesProductQuery(stock[1], "raqueta electrica mata sancudos"), true);
  assert.equal(matchesProductQuery(stock[6], "raqueta electrica"), false);
  assert.equal(matchesProductQuery(stock[2], "raqueta electrica mata sancudos"), false);
});

test("si entra stock deja de afirmar que está agotado", () => {
  const updated = stock.map(p => p.id === "r1" ? { ...p, stockUnits: 2, isVisible: true } : p);
  assert.equal(assessProductAvailability("raqueta electrica mata sancudos", updated), null);
});

test("un producto oculto con stock no se anuncia agotado", () => {
  const result = assessProductAvailability("raqueta electrica", stock.map(p => ({ ...p, stockUnits: p.id === "r1" ? 2 : p.stockUnits })))!;
  assert.equal(result.kind, "unavailable");
});

test("sin raqueta en el catálogo aún puede ofrecer un repelente, sin inventar existencias de raqueta", () => {
  for (const query of ["raqueta electrica mata sancudos", "raqueta electrica"]) {
    const result = assessProductAvailability(query, stock.filter(p => !p.id.startsWith("r")))!;
    assert.equal(result.kind, "absent");
    assert.deepEqual(result.alternativeIds, ["l1"]);
  }
});

test("una consulta clara ausente obtiene estado explícito; un servicio o saludo no es ausencia de stock", () => {
  assert.equal(assessProductAvailability("impresora laser", stock, "tienen impresora laser")?.kind, "absent");
  for (const query of ["hola", "eso", "quiero un asesor", "necesito una respuesta", "me puedes atender"]) {
    assert.equal(assessProductAvailability(query, stock), null, query);
  }
});

test("marca, modelo y medidas se conservan y las alternativas nunca son coincidencias exactas", () => {
  const result = assessProductAvailability("raqueta electrica 220v Acme", stock, "tiene raqueta electrica 220v Acme")!;
  assert.equal(result.kind, "absent");
  assert.match(result.label, /220v acme/);
  assert.equal(matchesProductQuery(stock[0], "raqueta electrica 220v Acme"), false);
  assert.match(assessProductAvailability("raqueta electrica Acme", stock, "tiene raqueta electrica Acme")!.label, /acme/);
});

test("una consulta genérica de raquetas no asume uso contra mosquitos si también hay modelos deportivos", () => {
  const result = assessProductAvailability("raquetas", stock.map(p => ({ ...p, stockUnits: 0 })))!;
  assert.equal(result.kind, "out-of-stock");
  assert.deepEqual(result.alternativeIds, []);
  assert.doesNotMatch(result.label, /matamosquitos/);
});
