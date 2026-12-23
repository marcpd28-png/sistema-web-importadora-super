import { execFile } from "node:child_process";
import sharp from "sharp";
import { downloadIncoming } from "./astra-media-files";
import { prisma } from "./prisma";

export function receiptMethod(raw: string) {
  const text = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
  if (
    !/\b(operacion|transaccion|constancia|referencia)\b/.test(text) ||
    /\b(fallida|rechazada|anulada|pendiente|error|cancelada|programada)\b/.test(
      text,
    )
  )
    return null;
  const yape =
    /\b(yapeaste|yapeo exitoso|pago con yape|enviaste por yape)\b/.test(text);
  const plin =
    /\b(plineaste|plin exitoso|pago con plin|enviaste por plin|plin realizado|plin enviado|plin exitosamente)\b/.test(
      text,
    );
  if (yape && plin) return null;
  if (yape) return "Yape";
  if (plin) return "Plin";
  if (
    !/\b(yape|plin)\b/.test(text) &&
    /\b(transferencia (bancaria |interbancaria )?(exitosa|realizada|enviada)|constancia de transferencia|transferiste)\b/.test(
      text,
    )
  )
    return "Transferencia";
  return null;
}

export async function readReceipt(bytes: Buffer) {
  const image = await sharp(bytes, { limitInputPixels: 24000000 })
    .rotate()
    .resize({ width: 850, withoutEnlargement: true })
    .greyscale()
    .png()
    .toBuffer();
  return new Promise<string | null>((resolve, reject) => {
    const child = execFile(
      "tesseract",
      ["stdin", "stdout", "-l", "spa", "--psm", "6"],
      {
        timeout: 16000,
        maxBuffer: 65536,
        env: { ...process.env, OMP_THREAD_LIMIT: "1" },
      },
      (err, out) => (err ? reject(err) : resolve(receiptMethod(out))),
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(image);
  });
}
// Evidence only. Never write to the order, the reported method or the settlement.
export async function inspectReceipt(read=readReceipt) {
  const f = await prisma.astraProof.findFirst({
    where: {
      kind: "IMAGE",
      inspectedAt: null,
      receivedAt: { gte: new Date(Date.now() - 86400000) },
    },
    orderBy: { receivedAt: "desc" },
  });
  if (!f) return;
  const { channel, conversationId, messageId, attachmentId } = f;
  if (channel !== "WEB" && channel !== "MESSENGER" && channel !== "WHATSAPP")
    return;
  const claimed = await prisma.astraProof.updateMany({
    where: { id: f.id, inspectedAt: null },
    data: { inspectedAt: new Date() },
  });
  if (!claimed.count) return;
  // Web proofs are deliberately unavailable to the catalog recognizer.
  // Read only a claimed proof whose source belongs to the same conversation.
  let bytes: Buffer;
  if(channel==="WEB"){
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
      media: { id: attachmentId || messageId, kind: "image" },
    },
  });
  const detectedMethod = await read(bytes);
  if (detectedMethod)
    await prisma.astraProof.updateMany({
      where: { id: f.id, detectedMethod: null },
      data: { detectedMethod },
    });
}
