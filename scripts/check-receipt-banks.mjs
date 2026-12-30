// Local OCR regression cases. Run with node --import tsx scripts/check-receipt-banks.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import sharp from "sharp";

const { readReceipt } = createRequire(import.meta.url)("../src/lib/astra-receipt-ocr.ts");

async function scan(lines, width) {
  const rows = lines.map((line, i) =>
    `<text x="35" y="${68 + i * 72}" fill="${i ? "#232735" : "#5b2675"}">${line}</text>`).join("");
  const svg = `<svg width="900" height="620" xmlns="http://www.w3.org/2000/svg">
    <rect width="900" height="620" fill="white"/>
    <g font-family="DejaVu Sans, sans-serif" font-size="38">${rows}</g></svg>`;
  const image = await sharp(Buffer.from(svg)).resize(width).jpeg({quality: 78}).toBuffer();
  return readReceipt(image);
}

for (const width of [900, 450]) {
  for (const bank of ["Interbank", "BCP", "Scotiabank"]) {
    const destination = bank === "BCP" ? "Interbank" : "BCP";
    const result = await scan(["Transferencia exitosa", "Desde " + bank, "Destino " + destination,
      "Importe S/ 130.50", "Comisión S/ 1.00", "Nro. de operación 00124589"], width);
    assert.equal(result?.method, "Transferencia");
    assert.equal(result.details.sourceBank, bank);
    assert.equal(result.details.destinationBank, destination);
    assert.equal(result.details.operation, "00124589");
    assert.equal(result.details.amountCents, 13050);
    console.log(bank, width, "OK");
  }
  const yape = await scan(["Yapeaste", "S/ 45.00", "Código de seguridad 321", "Destino Interbank",
    "Nro. de operación 00012345"], width);
  assert.equal(yape?.method, "Yape");
  assert.equal(yape.details.amountCents, 4500);
  assert.equal(yape.details.operation, "00012345");
  assert.equal(yape.details.destinationBank, "Interbank");
  assert.equal(await scan(["Constancia de transferencia", "Desde BCP", "S/ 45.00",
    "Operación 00012345", "Pendiente"], width), null);
  console.log("Yape y transferencia pendiente", width, "OK");
}
