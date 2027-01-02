import PDFDocument from "pdfkit";
import sharp from "sharp";
import { receiptBytes } from "../src/lib/astra-receipt-ocr";
import { confirmedDispatch } from "../src/lib/confirmed-sale";
import { quoteDocumentId } from "../src/lib/quote-document";
import { quoteResponse } from "../src/lib/erp-quote-document";

function attachment(name:string,mime:string,bytes:Buffer){
  if(!bytes.length || bytes.length>12*1024*1024)throw Error("Tamaño de adjunto");
  return {name,mime,data:bytes.toString("base64")};
}

// A real group transmission with unmistakably fictitious, non-financial documents.
export async function demo(){
  const doc=new PDFDocument({size:"A5",margin:38,info:{Title:"Super - Prueba de conexión"}});
  const chunks: Buffer[]=[];
  const complete=new Promise<Buffer>((resolve,reject)=>{
    doc.on("data",chunk=>chunks.push(chunk));
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });
  doc.font("Helvetica-Bold").fontSize(15).fillColor("#076451").text("IMPORTACIONES SUPER");
  doc.moveDown(2).fontSize(24).fillColor("#162d40").text("Prueba de envío automático");
  doc.moveDown().fontSize(14).text("Cotización de ejemplo").moveDown();
  doc.font("Helvetica").text("Pedido DEMO-VPS · Sin valor comercial").moveDown().text("1 unidad de demostración · S/ 0.00");
  doc.moveDown(3).font("Helvetica-Bold").fillColor("#9d3200").text("No cobrar ni despachar.");
  doc.end();
  const image=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="520"><rect width="900" height="520" fill="#12392e"/><g fill="white" font-family="sans-serif" x="60"><text x="60" y="105" font-size="32">IMPORTACIONES SUPER</text><text x="60" y="240" font-size="54">PRUEBA DE ADJUNTO</text><text x="60" y="323" font-size="35">DEMO-VPS · Sin valor de pago</text><text x="60" y="438" font-size="31">No corresponde a una venta real.</text></g></svg>')).png().toBuffer();
  return {id:"demo-v1",text:"🧪 *PRUEBA AUTOMÁTICA DEL VPS · NO DESPACHAR*\nPedido DEMO-VPS · Cliente de prueba\n1 unidad de demostración · S/ 0.00\nSe adjuntan dos archivos de ejemplo. Sin pago ni pedido real.",
    proofLabel:"DEMO-VPS · Prueba de comprobante · Sin valor de pago",
    files:[attachment("Cotizacion-DEMO-VPS.pdf","application/pdf",await complete),attachment("Comprobante-DEMO-VPS.png","image/png",image)]};
}

export async function prepareOrder(id:string,at:number){
  const sale=await confirmedDispatch(id,new Date(),null);
  if(!sale || +sale.confirmedAt!==at) return null;
  const {packet,proof}=sale;
  if(packet.missing.length || !proof || packet.files.length!==2 || packet.text.length>1000)throw Error("Ficha incompleta");
  const [quote,evidence]=packet.files;
  const quoteId=quoteDocumentId(quote.path);
  if(!quoteId)throw Error("Falta PDF");
  const [response,raw]=await Promise.all([quoteResponse(quoteId,false),receiptBytes(proof)]);
  if(!response.ok || !raw || raw.length>12*1024*1024)throw Error("Adjuntos no disponibles");
  const pdf=Buffer.from(await response.arrayBuffer());
  let receipt;
  if(proof.kind==="PDF" && raw.subarray(0,5).toString()==="%PDF-"){
    receipt=attachment(evidence.name+".pdf","application/pdf",raw);
  }else if(proof.kind==="IMAGE"){
    const image=sharp(raw,{limitInputPixels:40000000});
    const {format}=await image.metadata();
    if(!["jpeg","png","webp"].includes(format||""))throw Error("Formato de imagen");
    receipt=format==="jpeg"?attachment(evidence.name+".jpg","image/jpeg",raw):
      attachment(evidence.name+".png","image/png",format==="png"?raw:await image.png().toBuffer());
  }else throw Error("Formato de comprobante");
  // Payment, quote and receipt may have changed during the external downloads.
  const live=await confirmedDispatch(id,new Date(),null);
  if(!live || +live.confirmedAt!==at || live.proof?.id!==proof.id ||
    JSON.stringify(live.packet)!==JSON.stringify(packet))throw Error("La venta cambió");
  return {id:"order:"+id,at,text:packet.text,proofLabel:"Comprobante · "+packet.number,
    files:[attachment(quote.name,"application/pdf",pdf),receipt]};
}
