import { execFile } from "node:child_process";
import sharp from "sharp";
import { downloadIncoming } from "./astra-media-files";
import { publishReceiptNotice } from "./astra-receipt-balance";
import { prisma } from "./prisma";

import { realOrders } from "./order-scope";
import { reopenWithReceipt } from "./astra-collection";
import {completeReceipt,extractReceipt,compareScans,blockedReceipt} from "./receipt-fields";
import type {AstraProof} from "@prisma/client";
export {receiptMethod} from "./receipt-fields";

function convert(tool:string,args:string[],bytes:Buffer,maxBuffer=65536) {
  return new Promise<Buffer>((resolve,reject)=>{
    const child=execFile(tool,args,{timeout:16000,maxBuffer,encoding:"buffer",env:{...process.env,OMP_THREAD_LIMIT:"1"}},
      (err,out)=>err?reject(err):resolve(out));
    child.stdin?.on("error",reject);
    child.stdin?.end(bytes);
  });
}
export async function readReceipt(bytes:Buffer,pdf=false) {
  let pdfText = "";
  if(pdf){
    if(bytes.subarray(0,5).toString()!=="%PDF-")return null;
    const args=["--max-old-space-size=160","scripts/receipt-page.mjs"];
    const text=await convert(process.execPath,[...args,"text"],bytes);
    pdfText = text.toString();
    if(blockedReceipt(pdfText))return null;
    bytes=await convert(process.execPath,[...args,"image"],bytes,10000000);
  }
  const image=await sharp(bytes,{limitInputPixels:24000000}).rotate()
    .resize({width:1350,height:2400,fit:"inside",withoutEnlargement:true})
    .flatten({background:"white"}).greyscale().png().toBuffer();
  const first=(await convert("tesseract",["stdin","stdout","-l","spa","--psm","6"],image)).toString();
  if(blockedReceipt(first))return null;
  // Even a complete first result may contain a misread digit.
  const sparse=["stdin","stdout","-l","spa","--psm","11"];
  const alternate=await sharp(image).resize({width:1350,height:2400,fit:"inside"})
    .normalise().sharpen().png().toBuffer();
  const second=(await convert("tesseract",sparse,alternate).catch(()=>null))?.toString()??"";
  if (blockedReceipt(second)) return null;
  const match = compareScans(first, second, pdfText);
  if (match) return match;
  // Small colored headers may disappear in grayscale. Only retry plausible receipts.
  if(!/plin|yape|scotia|interbank|bcp|operaci[oó]n|importe|constancia|transacci[oó]n|cuenta|dep[oó]sito|transferencia/i.test(first+"\n"+second))return null;
  const color=(await convert("tesseract",sparse,bytes).catch(()=>null))?.toString()??"";
  return compareScans(first,second,color,pdfText);
}

// Promote an unsolicited file only after recognition. The order and settlement
// stay untouched. A stale scan cannot reopen a later decision by the team.
export async function saveReceiptEvidence(f: AstraProof, evidence: ReturnType<typeof extractReceipt>) {
  if (!evidence || !completeReceipt(evidence.details)) return;
  const { id, channel, conversationId, messageId, attachmentId, receivedAt } = f;
  return prisma.$transaction(async tx => {
    const saved = await tx.astraProof.updateMany({
      where: { id, channel, conversationId, messageId, attachmentId, kind: f.kind, detectedMethod: null },
      data: { kind: f.kind.replace(/^SCAN_/, ""), detectedMethod: evidence.method, receiptDetails: evidence.details },
    });
    if (!saved.count) return;
    const linked = await tx.astraProof.findUnique({where:{id},select:{orderId:true}});
    const orderId = linked?.orderId;
    if (!orderId) return;
    const pending = {orderId, channel, conversationId, confirmedAt:null, settlementKey:null,
      order:{...realOrders,status:"PENDING" as const, currencySymbol:"PEN"}};
    await tx.astraSale.updateMany({where:{...pending,paymentReportedAt:null},data:{paymentReportedAt:receivedAt}});
    await reopenWithReceipt(tx, {orderId, channel, conversationId, receivedAt});
    return orderId;
  });
}

export async function inspectReceipt(read = readReceipt) {
  const f = await prisma.astraProof.findFirst({
    where: {
      kind: {in:["IMAGE","PDF","SCAN_IMAGE","SCAN_PDF"]},
      channel:{in:["WEB","MESSENGER","WHATSAPP"]},
      inspectedAt: null,
      receivedAt: { gte: new Date(Date.now() - 86400000) },
    },
    orderBy: { receivedAt: "desc" },
  });
  if (!f) return;
  const { channel, conversationId } = f;
  if (channel !== "WEB" && channel !== "MESSENGER" && channel !== "WHATSAPP")
    return;
  const claimed = await prisma.astraProof.updateMany({
    where: { id: f.id, inspectedAt: null },
    data: { inspectedAt: new Date() },
  });
  if (!claimed.count) return;
  const kind = f.kind.replace(/^SCAN_/, "");
  const bytes = await receiptBytes({...f, kind});
  if (!bytes) return;
  const orderId = await saveReceiptEvidence(f, await read(bytes, kind === "PDF"));
  if (orderId) await publishReceiptNotice(orderId, channel, conversationId);
}

export async function receiptBytes(f:Pick<AstraProof,"channel"|"conversationId"|"messageId"|"attachmentId"|"kind">){
  const {channel,conversationId,messageId,attachmentId}=f;
  if(channel!=="WEB"&&channel!=="WHATSAPP"&&channel!=="MESSENGER")return;
  // Web proofs are deliberately unavailable to the catalog recognizer.
  // Read only a claimed proof whose source belongs to the same conversation.
  let bytes: Buffer;
  if(channel==="WEB"){
    if(f.kind!=="IMAGE")return;
    const photo=/^shop:(photo-[a-f0-9]{64}):0$/.exec(messageId);
    if(!photo || attachmentId || !await prisma.chatMessage.findFirst({where:{
      id:messageId,conversationId,senderType:"CUSTOMER",direction:"INBOUND",messageType:"IMAGE",
      conversation:{channel:"WEB"},OR:[{status:null},{status:{notIn:["deleted","failed"]}}]
    },select:{id:true}}))return;
    const {webPhoto}=await import("./web-voice");
    bytes=await webPhoto(photo[1]);
  }else bytes = await downloadIncoming({
    channel,
    conversationId,
    source: {
      id: messageId,
      media: { id: attachmentId || messageId, kind: f.kind==="PDF"?"document":"image" },
    },
  });
  return bytes;
}
