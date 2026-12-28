import assert from "node:assert/strict";
import { test } from "node:test";
import { answerFromProductFacts } from "./web-product-question";

test("La pregunta de la ficha devuelve el dato solicitado y evita interpretar un puerto como accesorio",()=>{
  assert.equal(answerFromProductFacts("¿Cuántos watts tiene?",["Potencia de 40 W","Batería recargable"]), "La potencia es de 40 W.");
  assert.equal(answerFromProductFacts("¿Incluye cable?",["Puerto para cable USB"]),undefined);
  assert.equal(answerFromProductFacts("¿Incluye cable?",["Incluye cable USB-C"]), "Incluye cable USB-C.");
  assert.equal(answerFromProductFacts("¿Cuál es el voltaje?",["Voltaje de 110 V","Voltaje de 220 V"]),undefined);
  assert.equal(answerFromProductFacts("¿Tiene Bluetooth?",["Tiene Wi-Fi"]),undefined);
});

test("La ficha técnica responde con frases naturales y omite las etiquetas numeradas",()=>{
  assert.equal(answerFromProductFacts("¿Qué resolución tiene la cámara?",["Característica 1 · Cámara Full HD."]),
    "La cámara graba en Full HD.");
  assert.equal(answerFromProductFacts("¿Tiene visión nocturna?",["Característica 3: Visión nocturna y detección de movimiento"]),
    "Sí, tiene visión nocturna.");
  assert.equal(answerFromProductFacts("¿Incluye cable?",["Característica 2 · No incluye cable USB-C"]),
    "No incluye cable USB-C.");
});
