import test from "node:test";
import assert from "node:assert/strict";
import { compareScans, extractReceipt, fieldsSchema } from "./receipt-fields";
import { receiptBreakdown } from "./payment-balance";
import { paymentNotice } from "./astra-wallet";

test("La app de Yape, el banco de destino y la clave de seguridad son datos distintos", () => {
  const read = extractReceipt("Yape\nS/ 82.50\nCódigo de seguridad 321\nDestino: Interbank\nN° de operación: 00012345");
  assert.equal(read?.method, "Yape");
  assert.equal(read?.details.operation, "00012345");
  assert.equal(read?.details.destinationBank, "Interbank");
  assert.equal(read?.details.sourceBank, undefined);
  assert.equal(extractReceipt("Yape\nDestino BCP\nOperación 00012345"), null);
  assert.equal(extractReceipt("¡Yapeaste! S/ 15\nCódigo de seguridad 987654\nNro. de operación"), null);
});

test("Las transferencias separan el origen del destino sin inferir la dirección por un logotipo", () => {
  for (const [label, bank] of [["BCP","BCP"],["Interbank","Interbank"],["Scotia Bank Perú","Scotiabank"],
    ["Banco de Crédito del Perú","BCP"],["Scotiabank","Scotiabank"]]) {
    const read = extractReceipt("Transferencia a otros bancos realizada con éxito\nDesde: " + label +
      "\nBanco de destino\nBBVA\nMonto transferido S/ 1,245.60\nComisión S/ 2.50\nCódigo de operación: 00124589");
    assert.equal(read?.method, "Transferencia");
    assert.equal(read?.details.sourceBank, bank);
    assert.equal(read?.details.destinationBank, "BBVA");
    assert.equal(read?.details.amountCents, 124560);
    assert.equal(read?.details.operation, "00124589");
  }
  const plain = extractReceipt("Scotiabank\nTransferencia exitosa\nS/ 33.50\nOperación 100020")?.details;
  assert.equal(plain?.bank, "Scotiabank");
  assert.equal(plain?.sourceBank, undefined);
  assert.equal(plain?.destinationBank, undefined);
  assert.ok(fieldsSchema.safeParse({amountCents:500,operation:null,bank:"BCP",date:null,time:null,store:false}).success);
});

test("Reconoce etiquetas y saltos de línea sin tomar la referencia del cliente ni la comisión", () => {
  const read = extractReceipt("Transferencia interbancaria\nOperación realizada con éxito\nBanco emisor: BCP\nBanco receptor: Scotiabank\nImporte\nS/ 35.00\nComisión\nS/ 1.00\nN° de op. 00012345\nReferencia del cliente 00999999");
  assert.equal(read?.details.sourceBank, "BCP");
  assert.equal(read?.details.destinationBank, "Scotiabank");
  assert.equal(read?.details.operation, "00012345");
  assert.equal(read?.details.amountCents, 3500);
  assert.equal(extractReceipt("Transferencia exitosa Nro. de operación 001234 5678"), null);
  assert.equal(extractReceipt("Yapeaste S/ 20.00\nOperación 0012O3")?.details.operation, "0012O3");
});

test("Descarta operaciones no realizadas y no suma formularios ni avisos de programación", () => {
  for (const line of ["por confirmar", "no fue realizada", "en validación", "en curso", "en proceso",
    "no se completó", "no exitosa", "pendiente", "revertida", "programada", "rechazada", "anulada"]) {
    assert.equal(extractReceipt("Constancia de transferencia\nScotiabank\nS/ 35.00\nOperación 00123456\n" + line), null, line);
  }
  for (const line of ["Scotiabank", "Transferencia a otros bancos", "Yape", "Plin", "BCP · Interbank", "MiBCP"]) {
    assert.equal(extractReceipt(line + "\nS/ 35.00\nOperación 00123456"), null);
  }
});

test("Las pasadas en conflicto no eligen un banco, operación o monto por azar", () => {
  const a = "Transferencia exitosa\nDesde Interbank\nDestino BCP\nS/ 35.00\nOperación 00123456";
  const b = "Transferencia exitosa\nDesde Scotiabank\nDestino BCP\nS/ 85.00\nOperación 00123458";
  assert.equal(compareScans(a, b), null);
  const sameAmounts = compareScans(a, a.replace("Interbank", "Scotiabank"));
  assert.equal(sameAmounts?.details.sourceBank, undefined);
  assert.equal(sameAmounts?.details.destinationBank, "BCP");
  assert.equal(compareScans(a, "Transferencia no realizada"), null);
  assert.equal(compareScans(a, "Yapeaste"), null);
  assert.equal(compareScans("Yapeaste S/ 10.00\nOperación", "00123456"), null);
});

test("La vista de abonos conserva el código por archivo y detiene el saldo con lecturas contradictorias", () => {
  const text = "Transferencia exitosa\nDesde Scotiabank\nDestino BCP\nS/ 45.00\nOperación 00123899";
  const first = extractReceipt(text);
  const second = extractReceipt("Yapeaste S/ 55.00\nOperación 00987654");
  const {entries, balance} = receiptBreakdown(10000, [first, second].map(r => ({ receiptDetails:r?.details })));
  assert.equal(entries[0].bankLabel, "Desde Scotiabank · Destino BCP");
  assert.deepEqual(entries.map(e => e.operation), ["00123899", "00987654"]);
  assert.equal(balance?.differenceCents, 0);
  const conflict = compareScans(text, text.replace("00123899", "00123898"));
  assert.equal(receiptBreakdown(4500, [{receiptDetails:conflict?.details}]).balance?.review, true);
  assert.equal(extractReceipt("Yapeaste S/ 12\nOperación N123456\nReferencia 553322")?.details.operation, "N123456");
  assert.equal(extractReceipt("Transferencia exitosa S/ 1 245.00\nOperación 123456"), null);
});

test("Una imagen ajena, un formulario o una captura incompleta no identifican el pago", () => {
  const ok = "¡Yapeaste! S/ 49.90\nOriginal JJ SAC\nOperación 00123456";
  for (const text of [
    "Pago con Yape S/ 49.90\nOperación 00123456", "¡Yapeaste! Nro. de operación",
    "Plineaste S/ 12.00 Operación", "Transferencia exitosa Operación 123456",
    "Depósito en cuenta S/ 12 Operación 123456", "Yapeaste S/ 0 Operación 123456",
    "Si yapeaste S/ 49.90 Operación 00123456", "No yapeaste S/ 49.90 Operación 00123456", "Ejemplo de comprobante " + ok,
    "Solicitud de pago " + ok, ok + " Sin valor", ok + " Plin", ok + " Saldo insuficiente",
    ok + " Operación 00999999", ok + " S/ 120.00",
  ]) assert.equal(extractReceipt(text), null, text);
  assert.equal(compareScans(ok, ""), null);
  assert.equal(compareScans(ok, "Foto de producto"), null);
  assert.equal(compareScans(ok, ok.replace("49.90","49.99")), null);
  assert.equal(compareScans(ok, ok, "Operación 00999999"), null);
  assert.equal(compareScans(ok, ok)?.method, "Yape");
});

test("Avisar de una transferencia desde Scotiabank no cambia la cuenta de cobro", () => {
  assert.equal(paymentNotice("Ya transferí desde Scotiabank al BCP")?.method, "Transferencia");
  assert.equal(paymentNotice("Ya transferí desde Interbank")?.method, "Transferencia");
  assert.equal(paymentNotice("Transferí desde BCP a Interbank")?.method, "Transferencia");
  assert.equal(paymentNotice("¿Puedo transferir desde Scotiabank?"), undefined);
  assert.equal(paymentNotice("Aceptan Scotiabank"), undefined);
});
