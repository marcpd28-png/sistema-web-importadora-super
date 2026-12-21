import test from "node:test";
import assert from "node:assert/strict";
import {
  followupWindow,
  pendingIntent,
  safeInquiry,
} from "./astra-resume-quote";

test("Solo recupera consultas concretas y recordatorios expresos", () => {
  assert.equal(pendingIntent(["Me puede cotizar", "?"], 1), "price");
  assert.equal(pendingIntent(["Y sus características"], 2), "details");
  assert.equal(pendingIntent(["Me puedes enviar la foto"], 1), "photo");
  assert.equal(pendingIntent(["Recuérdame en una hora"], 1), "reminder");
  assert.equal(pendingIntent(["Una parecida"], 2), "choose");
  for (const texts of [
    [],
    [""],
    ["?"],
    ["sí"],
    ["otro día"],
    ["precio", "ya no deseo"],
    ["precio", "foto"],
    ["foto", ""],
  ])
    assert.equal(pendingIntent(texts, 1), undefined);
});

test("No insiste ante rechazo, pago o intervención humana", () => {
  for (const text of [
    "Ya pagué",
    "No me escribas",
    "No gracias",
    "Asesora por favor",
    "Ya no quiero",
    "Reclamo",
    "Yape",
    "Comprobante",
    "Te aviso",
    "https://example.org",
  ])
    assert.equal(safeInquiry(["precio", text]), false, text);
});

test("Horario de Lima y margen de seguridad del canal", () => {
  const day = new Date("2026-12-21T14:00:00Z");
  const ok = (min: number, requested = false) =>
    followupWindow(min * 60000, day, requested);
  assert.equal(ok(9), false);
  assert.equal(ok(10), true);
  assert.equal(ok(59, true), false);
  assert.equal(ok(60, true), true);
  assert.equal(ok(90, true), false);
  assert.equal(ok(1435), false);
  assert.equal(
    followupWindow(3600000, new Date("2026-12-22T01:00:00Z")),
    false,
  );
});
