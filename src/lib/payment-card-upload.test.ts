import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { preparePaymentCards } from "./payment-card-upload";
import { maxCardBatch, officialCardName } from "./payment-card";

async function sample() {
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: "blue" } }).png().toBuffer();
  return new File([new Uint8Array(png)], "Mi QR.png", { type: "image/png" });
}
test("normaliza la imagen y conserva el nombre y el archivo de origen", async () => {
  const form = new FormData();
  form.append("file", await sample());
  form.append("name", "  Plin   tienda ");
  const [card] = await preparePaymentCards(form, "admin");
  assert.equal(card.name, "Plin tienda");
  assert.equal(card.filename, "Mi QR.png");
  assert.equal(card.createdBy, "admin");
  assert.equal((await sharp(card.jpeg).metadata()).format, "jpeg");
});

test("rechaza archivos falsos, nombres ambiguos y lotes inválidos", async () => {
  const file = await sample();
  const form = new FormData();
  form.append("file", new File(["archivo"], "falso.png", { type: "image/png" }));
  form.append("name", "Principal");
  await assert.rejects(preparePaymentCards(form, "admin"), /válida/);
  form.set("file", file);
  for (const name of ["  ", officialCardName, "x".repeat(61)]) {
    form.set("name", name);
    await assert.rejects(preparePaymentCards(form, "admin"), /nombre distinto/);
  }
  form.set("name", "Tarjeta");
  form.append("file", file);
  await assert.rejects(preparePaymentCards(form, "admin"), /cada una/);
  form.append("name", " TARJETA ");
  await assert.rejects(preparePaymentCards(form, "admin"), /nombre distinto/);
  for (let i = 2; i <= maxCardBatch; i++) {
    form.append("name", "Tarjeta " + i);
    form.append("file", file);
  }
  await assert.rejects(preparePaymentCards(form, "admin"), /hasta seis/);
});
