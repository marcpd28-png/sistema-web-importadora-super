import test from "node:test";
import assert from "node:assert/strict";
import { facebookQuickReplies, facebookSuggestion } from "./facebook-suggestion";

test("Las sugerencias públicas no repiten teléfonos ni inventan precios", () => {
  assert.equal(facebookSuggestion("¿Hacen envíos? 999999999"), facebookQuickReplies.Envíos);
  assert.match(facebookSuggestion("¿Cuánto cuesta?"), /unidades/);
  assert.equal(facebookSuggestion("¿Precio por mayor?"), facebookQuickReplies["Por mayor"]);
  assert.equal(facebookSuggestion("Reclamo por demora de envío"), "");
  assert.equal(facebookSuggestion(""), "");
});
