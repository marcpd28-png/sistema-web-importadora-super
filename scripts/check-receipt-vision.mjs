// Only synthetic fixtures. No customer media, payment records or outbound chats.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import sharp from "sharp";
const load = createRequire(import.meta.url);
const { observeReceipt, receiptVisionEnabled } = load("../src/lib/receipt-vision.ts");
const { auditReceipt } = load("../src/lib/astra-receipt-ocr.ts");

async function fixture(lines) {
  const text = lines.map((s,i)=>'<text x="40" y="'+(70+i*75)+'">'+s+'</text>').join("");
  return sharp(Buffer.from('<svg width="900" height="660" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="660" fill="white"/><g font-family="DejaVu Sans, sans-serif" font-size="38">'+text+'</g></svg>')).jpeg({quality:94}).toBuffer();
}
const product=await fixture(["CATALOGO DE PRODUCTOS","Ventilador de techo","Precio S/ 45.00","Aceptamos Yape y Plin"]);
const local=await auditReceipt(product,false,async()=>{throw Error("Unexpected image");});
assert.equal(local,null);
const testFile=await fixture(["Yapeaste","S/ 45.00","ORIGINAL J.J. S.A.C.","30/12/2026 14:26","Codigo de seguridad 321","Destino Interbank","Nro. de operacion 00012345"]);
const data={kind:"receipt",state:"completed",cents:4500,method:"Yape",operation:"00012345",recipient:"Original JJ SAC",date:"2026-12-30",time:"14:26",security:"321",sourceBank:"",destinationBank:"Interbank"};
const test=await auditReceipt(testFile,false,async()=>data);
assert.equal(test?.details.crossChecked,true,test?.details.warning ?? "Missing synthetic reading");
assert.equal(JSON.stringify(test).includes('"security"'),false);
const wrong=await auditReceipt(testFile,false,async()=>({...data,recipient:"Otra persona"}));
assert.equal(wrong?.details.warning,"beneficiary");
console.log("Receipt cross-check verified: local OCR and synthetic visual readings");
if (process.argv.includes("--live-product")) {
  assert.ok(receiptVisionEnabled(),"Receipt vision disabled");
  const result=await observeReceipt(product);
  assert.ok(result && ["product","other"].includes(result.kind),"Visual product exclusion not verified");
  console.log("Receipt live AI verified: synthetic product excluded");
}
