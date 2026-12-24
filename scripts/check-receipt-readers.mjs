// Synthetic, local-only smoke test. No customer data, calls to the store or database writes.
import PDFDocument from "pdfkit";
import sharp from "sharp";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {readReceipt}=require("../src/lib/astra-receipt-ocr.ts");
const pdf=new PDFDocument({size:"A5"});
const buffers=[];
const ready=new Promise(resolve=>pdf.on("end",()=>resolve(Buffer.concat(buffers))));
pdf.on("data",chunk=>buffers.push(chunk));
pdf.fontSize(16).text("Constancia de deposito en cuenta").text("Importe S/ 128.00").text("Operacion 00000123").end();
const parsed=await readReceipt(await ready,true).catch(()=>null);
console.log("Receipt PDF",parsed?.method==="Depósito"&&parsed.details.amountCents===12800?"verified":"check configuration");
const sample=await sharp(Buffer.from('<svg width="850" height="450" xmlns="http://www.w3.org/2000/svg"><rect width="850" height="450" fill="white"/><g font-family="DejaVu Sans" font-size="42"><text x="60" y="90">Yapeaste</text><text x="60" y="170">S/ 289.00</text><text x="60" y="250">Original JJ SAC</text><text x="60" y="340">Operacion 00123456</text></g></svg>')).png().toBuffer();
const scan=await readReceipt(sample).catch(()=>null);
console.log("Receipt OCR",scan?.method==="Yape"&&scan.details.amountCents===28900?"verified":"check configuration");
for(const [expected,heading] of [["Plin","Plin"],["Transferencia","Transferencia exitosa"]]){
  const lines=[heading,"Importe S/ 130.00","Enviado a la cuenta","Operacion 00124589"];
  const text=lines.map((line,i)=>'<text x="50" y="'+(80+i*85)+'">'+line+'</text>').join("");
  const photo=await sharp(Buffer.from('<svg width="850" height="440" xmlns="http://www.w3.org/2000/svg"><rect width="850" height="440" fill="white"/><g font-family="DejaVu Sans" font-size="42">'+text+'</g></svg>')).png().toBuffer();
  const reading=await readReceipt(photo).catch(()=>null);
  console.log("Receipt OCR",expected,reading?.method===expected&&reading.details.amountCents===13000?"verified":"check configuration");
}
