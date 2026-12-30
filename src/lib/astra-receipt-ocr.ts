import { execFile } from "node:child_process";
import sharp from "sharp";
import { downloadIncoming } from "./astra-media-files";
import { publishReceiptNotice } from "./astra-receipt-balance";
import { prisma } from "./prisma";

import { realOrders } from "./order-scope";
import { reopenWithReceipt } from "./astra-collection";
import { crossCheck, observeReceipt, receiptAge } from "./receipt-vision";
import { imageKeys, reuseWarning, type Inspection } from "./receipt-reuse";
import { methodKey } from "./payment-evidence";
import {completeReceipt,compareScans,blockedReceipt,mentionsStore, type ReceiptWarning} from "./receipt-fields";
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
async function scanReceipt(bytes:Buffer,pdf=false) {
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
  if (match) return {match, bytes, scans:[first,second,pdfText]};
  // Small colored headers may disappear in grayscale. Only retry plausible receipts.
  if(!/plin|yape|scotia|interbank|bcp|operaci[oó]n|importe|constancia|transacci[oó]n|cuenta|dep[oó]sito|transferencia/i.test(first+"\n"+second))return null;
  const color=(await convert("tesseract",sparse,bytes).catch(()=>null))?.toString()??"";
  const scans = [first,second,color,pdfText];
  if (blockedReceipt(color)) return null;
  return {match:compareScans(first,second,color,pdfText),bytes,scans};
}

// Diagnostic reader for offline OCR fixtures. Never use alone for a customer.
export async function readReceipt(bytes: Buffer,pdf=false) {
  return (await scanReceipt(bytes,pdf))?.match ?? null;
}

export async function auditReceipt(bytes: Buffer, pdf=false, observe=observeReceipt): Promise<Inspection|null> {
  const result = await scanReceipt(bytes,pdf);
  if (!result) return null;
  const {match,scans} = result;
  // Avoid uploading unrelated photos or the store's payment instructions.
  if (!match && !scans.some(s=>/yapeaste|plineaste|transferencia|dep[oó]sito|constancia|c[oó]digo de seguridad/i.test(s)
        && /operaci[oó]n|transacci[oó]n|importe|s\s*\//i.test(s))) return null;
  const jpeg = await sharp(result.bytes,{limitInputPixels:24000000}).rotate()
    .resize({width:1350,height:2400,fit:"inside",withoutEnlargement:true})
    .flatten({background:"white"}).jpeg({quality:90}).toBuffer();
  const visual = await observe(jpeg).catch(()=>null);
  if (visual && !["receipt","unreadable"].includes(visual.kind)) return null;
  if (!match && visual?.kind!=="receipt") return null;
  // Some fonts make Tesseract read the second J as a bracket. Retry the
  // name alone with a general alphanumeric alphabet, never substitute a letter
  // or use the retry to change any payment field. Vision must still agree.
  if (match && !match.details.store && visual?.kind==="receipt" && scans.some(s=>/\boriginal\b/i.test(s))) {
    const plain = await sharp(result.bytes,{limitInputPixels:24000000}).rotate()
      .resize({width:1350,height:2400,fit:"inside",withoutEnlargement:true})
      .flatten({background:"white"}).greyscale().png().toBuffer();
    const alphabet = "tessedit_char_whitelist=ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789. ";
    for (const width of [0,1200]) {
      const args = ["stdin","stdout","-l","spa","--psm",width ? "11" : "6","-c",alphabet];
      const image = width ? await sharp(plain).resize({width,height:2800,fit:"inside"}).png().toBuffer() : plain;
      const retry = await convert("tesseract",args,image).catch(()=>null);
      if (retry && mentionsStore(retry.toString())) {
        match.details.store = true;
        break;
      }
    }
  }
  const warning: ReceiptWarning|undefined = !visual ? "unavailable" :
    !match || visual.kind==="unreadable" ? "illegible" : crossCheck(match,visual,scans);
  const details = match?.details ?? {amountCents:null,operation:null,bank:null,date:null,time:null,store:false};
  return {method:match?.method ?? "",keys:await imageKeys(bytes,result.bytes),
    details:{...details,...(warning ? {warning} : {crossChecked:true as const})}};
}

// Promote an unsolicited file only after recognition. The order and settlement
// stay untouched. A stale scan cannot reopen a later decision by the team.
export async function saveReceiptEvidence(f: AstraProof, evidence: Inspection|null) {
  if (!evidence || (!evidence.details.warning && !completeReceipt(evidence.details))) return;
  const { id, channel, conversationId, messageId, attachmentId, receivedAt } = f;
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "AstraProof" WHERE id = ${id} FOR UPDATE`;
    const linked = await tx.astraProof.findUnique({where:{id},select:{orderId:true,
      sale:{select:{reportedMethod:true,order:{select:{createdAt:true}}}}}});
    if (!linked) return;
    const {orderId,sale} = linked;
    const repeat = await reuseWarning(tx,{...f,orderId},evidence);
    const declared = methodKey(sale?.reportedMethod);
    const warning = repeat ?? evidence.details.warning ??
      (evidence.details.crossChecked ? receiptAge(evidence,receivedAt,sale?.order.createdAt) : undefined) ??
      (declared!=="unknown" && declared!==methodKey(evidence.method) ? "reported" : undefined);
    const saved = await tx.astraProof.updateMany({
      where: { id, orderId, channel, conversationId, messageId, attachmentId, kind: f.kind, detectedMethod: null },
      data: { kind: f.kind.replace(/^SCAN_/, ""), detectedMethod: warning ? null : evidence.method,
        receiptDetails: {...evidence.details,...evidence.keys,...(warning && {warning}),...(repeat && {duplicate:true})} },
    });
    if (!saved.count) return;
    if (!orderId) return;
    const pending = {orderId, channel, conversationId, confirmedAt:null, settlementKey:null,
      order:{...realOrders,status:"PENDING" as const, currencySymbol:"PEN"}};
    await tx.astraSale.updateMany({where:{...pending,paymentReportedAt:null},data:{paymentReportedAt:receivedAt}});
    if (warning) return;
    await reopenWithReceipt(tx, {orderId, channel, conversationId, receivedAt});
    return orderId;
  });
}

export async function inspectReceipt(read: (bytes:Buffer,pdf:boolean)=>Promise<Inspection|null> = auditReceipt) {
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
