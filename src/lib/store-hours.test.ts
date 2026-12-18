import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_STORE_HOURS, isStoreHoursQuestion, storeHoursAnswer } from "./store-hours";

test("el horario incluye los dos tramos de atención", () => {
  for (const message of ["cual es su horario", "a que hora cierran los sabados"]) {
    assert.ok(isStoreHoursQuestion(message));
    const reply = storeHoursAnswer(message, DEFAULT_STORE_HOURS);
    assert.match(reply, /lunes a sábado de 8:00 a\. m\. a 7:00 p\. m\. y los domingos de 8:00 a\. m\. a 8:00 p\. m\./i);
    assert.doesNotMatch(reply, /p\. m\.\./);
  }
});

test("el asistente distingue el horario del domingo de los envíos y respeta horarios personalizados", () => {
  for (const message of ["se abre los domingo tambien a que hora", "atienden los domingos", "y el domingo"]) {
    assert.ok(isStoreHoursQuestion(message));
    assert.equal(storeHoursAnswer(message, DEFAULT_STORE_HOURS), "Los domingos atendemos de 8:00 a. m. a 8:00 p. m. De lunes a sábado atendemos de 8:00 a. m. a 7:00 p. m.");
    assert.equal(storeHoursAnswer(message, "Cerrado por feriado"), "Cerrado por feriado");
  }
  assert.equal(isStoreHoursQuestion("hacen envios los domingos"), false);
});
