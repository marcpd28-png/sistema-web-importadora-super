import assert from "node:assert/strict";
import test from "node:test";
import { advisorHue } from "./advisor-color";

test("cada asesora de la bandeja tiene un color distinto", () => {
  const hues = ["Candy", "dayana", "Geydy", "Kimberlin"].map(advisorHue);
  assert.equal(new Set(hues).size, hues.length);
});

test("el color se conserva con mayúsculas, tildes, espacios o apellido", () => {
  assert.equal(advisorHue("  KÍMBERLIN Pérez "), advisorHue("Kimberlin"));
  assert.equal(advisorHue("Dayana"), advisorHue("dayana"));
  assert.equal(advisorHue(" Sofía "), advisorHue("sofia"));
});
