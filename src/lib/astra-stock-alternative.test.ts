import assert from "node:assert/strict";
import test from "node:test";
import { stockAlternatives, unavailableByName } from "./astra-stock-alternative";

const item = (code: string, name: string, stockUnits = 10) => ({
  id: "sku-" + code, name, code, category: "Tecnología", brand: null, stockUnits,
  unitPrice: 450, isVisible: stockUnits > 0, externalCode: null,
});
test("Compara la cantidad de pantallas adicionales y las pulgadas, sin vender un accesorio ni la variante equivocada", () => {
  const original = item("O979", '(O979) BLACKVIEW SCREEN-GREY+BLACK EXTENSOR DE PANTALLA DCM6 14"', 0);
  const other = item("PC401", 'SQ EXTENSOR DE PANTALLA PARA LAPTOP PARA 2 PANTALLAS DE 14" S2');
  const rows = [original, item("O832", 'BLACKVIEW EXTENSOR SCREEN-GREY-BLACK SCM6 14" pantalla'),
    item("PC402", 'SQ EXTENSOR DE PANTALLA PARA LAPTOP PARA UNA PANTALLA DE 14"'),
    item("N99", 'FUNDA PARA EXTENSOR DE PANTALLA PARA 2 PANTALLAS DE 14"'),
    item("N10", 'EXTENSOR DE PANTALLA PARA LAPTOP PARA 2 PANTALLAS DE 16"'),
    item("N11", 'MONITOR PORTÁTIL DE 14"'), other];
  assert.deepEqual(stockAlternatives(original, rows), [other]);
  assert.equal(unavailableByName("precio del o979", rows), original);
  assert.equal(unavailableByName("precio del dcm6", rows), original);
  assert.equal(unavailableByName("precio del pc401", rows), undefined);
  assert.equal(unavailableByName("o979 y pc401", rows), undefined);
  assert.equal(unavailableByName("dcm6", [...rows, item("XX10", "DCM6")]), undefined);
});
test("También ofrece alternativas de otras familias, sin mezclar usos ni recomendar productos ocultos", () => {
  const source = item("AA10", "Parlante portátil Bluetooth X1", 0);
  const choice = item("AA11", "Parlante portátil Bluetooth X2");
  const rows = [choice, item("AB01", "Parlante Bluetooth para auto"), item("BB90", "Micrófono portátil Bluetooth"),
    { ...item("AA13", "Parlante portátil Bluetooth X3"), isVisible: false },
    { ...item("AA14", "Parlante portátil Bluetooth X4"), unitPrice: 1 },
    item("AA15", "Parlante portátil Bluetooth X5", 0), item("CC20", "Cable para parlante portátil Bluetooth")];
  assert.deepEqual(stockAlternatives(source, rows), [choice]);
  assert.deepEqual(stockAlternatives({ ...source, stockUnits: 4 }, rows), []);
})
