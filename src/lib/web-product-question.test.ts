import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFromProductFacts } from "./web-product-question";

test("La pregunta de la ficha devuelve el dato solicitado y evita interpretar un puerto como accesorio",()=>{
  assert.equal(answerFromProductFacts("¿Cuántos watts tiene?",["Potencia de 40 W","Batería recargable"]), "Potencia de 40 W.");
  assert.equal(answerFromProductFacts("¿Incluye cable?",["Puerto para cable USB"]),undefined);
  assert.equal(answerFromProductFacts("¿Incluye cable?",["Incluye cable USB-C"]), "Incluye cable USB-C.");
  assert.equal(answerFromProductFacts("¿Cuál es el voltaje?",["Voltaje de 110 V","Voltaje de 220 V"]),undefined);
  assert.equal(answerFromProductFacts("¿Tiene Bluetooth?",["Tiene Wi-Fi"]),undefined);
});
