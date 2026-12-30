import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { collectProof } from "./astra-collection";
import { defaults,policySchema } from "./astra-policy";
import { prisma } from "./prisma";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { syncWebTurn, webIdentity } from "./web-inbox";

// Keep recordings private and independent of the current deployment directory.
const voiceDirectory = () => process.env.WEB_VOICE_DIR || path.join(homedir(), ".importadora", "web-voice");
const voiceFile = (id: string) => path.join(voiceDirectory(), id + ".mp3");

export async function voiceResponse(id: string, request: Request) {
  const headers = new Headers({
    "Cache-Control": "private, no-store", "Content-Type": "audio/mpeg",
    "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes",
  });
  if (!/^voice-[a-f0-9]{64}$/.test(id)) return new Response(null, { status: 404 });
  const bytes = await readFile(voiceFile(id)).catch(() => null);
  if (!bytes) return new Response(null, { status: 404 });
  const range = request.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/);
  const start = Number(range?.[1] || 0);
  const end = Math.min(Number(range?.[2] || bytes.length - 1), bytes.length - 1);
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + bytes.length } });
  if (range) headers.set("Content-Range", "bytes " + start + "-" + end + "/" + bytes.length);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: range ? 206 : 200, headers });
}

export async function webPhoto(id: string) {
  if (!/^photo-[a-f0-9]{64}$/.test(id)) throw new Error("Invalid image");
  return readFile(path.join(voiceDirectory(), id+".jpg"));
}

export async function saveVoice(sessionId: string, requestId: string, mp3: Buffer) {
  return saveWebAttachment(sessionId,requestId,mp3,false);
}
export class WebPaymentProofError extends Error {}

export async function saveWebAttachment(sessionId:string,requestId:string,bytes:Buffer,photo:boolean,
  payment?: { number: string; method: string }) {

  const { conversationId, code } = webIdentity(sessionId, "");
  const id = (photo?"photo-":"voice-") + createHash("sha256").update(conversationId + ":" + requestId).digest("hex");
  await mkdir(voiceDirectory(), { recursive: true, mode: 0o700 });
  const tmp = path.join(voiceDirectory(), randomUUID() + ".tmp");
  try {
    await writeFile(tmp, bytes, { flag: "wx", mode: 0o600 });
    const row = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
      const state = await lockWebChat(tx, conversationId);
      const auto = !state?.assignedUserId && (!state || state.botEnabled) &&
        !!(await tx.astraDeliveryChannel.findUnique({where:{channel:"WEB"}}))?.enabledFrom;
      const previous = await tx.shopAssistantLog.findUnique({ where: { id } });
      if (previous) return previous;
      if (payment && !await tx.astraSale.findFirst({
        where: { channel: "WEB", conversationId, confirmedAt: null, settlementKey: null,
          order: { orderNumber: payment.number, status: "PENDING", isTest: false, currencySymbol: "PEN" },
          OR: [{ handoff: null }, { handoff: { kind: { not: "shipping" } } }, { handoff: { shippingCents: { not: null } } }] },
        select: { orderId: true },
      })) throw new WebPaymentProofError("El pedido no está disponible para registrar el comprobante. Revisa el estado en el chat.");
      const log = await tx.shopAssistantLog.create({ data: {
        id, sessionId, intent: photo?"web-photo":"web-voice", userMessage: photo?"Foto de producto":"Nota de voz", createdAt: new Date(),
      } });
      await syncWebTurn(tx, log);
      if (photo) {
        const messageId="shop:"+id+":0";
        const proof=await collectProof(tx,{channel:"WEB",conversationId,messageId,
          receivedAt:log.createdAt,text:payment ? "Ya pagué por " + payment.method + " " + payment.number : "",
          files:[{attachmentId:"",kind:"IMAGE"}]});
        if (payment && !proof?.orderId) throw new WebPaymentProofError("El pedido cambió de estado. Actualiza el chat antes de reintentar.");
        if(proof){
          log.userMessage=proof.candidate ? "Imagen" : proof.orderId?"Archivo para verificar el pago":"Archivo pendiente de asociar a un pedido";
          await tx.shopAssistantLog.update({where:{id},data:{userMessage:log.userMessage}});
          await tx.chatMessage.update({where:{id:messageId},data:{content:log.userMessage}});
          const revision=auto && await tx.astraPolicy.findFirst({where:{channel:"WEB"},orderBy:{revision:"desc"}});
          const policy=revision?policySchema.safeParse(revision.config).data:defaults;
          // An explicit payment pauses the sales bot. A follow-up sent with
          // the chat paperclip can still answer the same pending balance.
          const followUp = !payment && !state?.assignedUserId && proof.orderId &&
            await tx.chatMessage.findFirst({
              where: { conversationId, senderType: "BOT", id: { startsWith: "astra-balance-" },
                status: { in: ["sent", "read"] },
                AND: [{ metadata: { path: ["balanceOrderId"], equals: proof.orderId } },
                  { metadata: { path: ["partial"], equals: true } }] },
              select: { id: true },
            });
          if(payment || followUp || (auto && policy?.enabled && process.env.SUPER_BOT_LIVE_AI_ENABLED==="true" &&
            (await tx.storeSettings.findUnique({where:{id:1}}))?.botMasterSwitch)){
            const ack="astra-proof-"+id;
            await tx.chatMessage.create({data:{id:ack,externalMessageId:ack,conversationId,createdAt:new Date(+log.createdAt+1),
              direction:"OUTBOUND",senderType:"BOT",messageType:"TEXT",status:"sent",content:proof.text,metadata:{astra:true,proofOrderId:proof.orderId ?? null}}});
          }
        }
      }
      await tx.conversation.update({
        where: { id: conversationId },
        data: { botEnabled: payment ? false : auto, status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR" },
      });
      // No advisor can see a committed message until its audio is ready.
      await rename(tmp, photo ? path.join(voiceDirectory(),id+".jpg") : voiceFile(id));
      return log;
    });
    notifyWebChat(conversationId);
    return { chatCode: code, message: {
      id: id + ":user", role: "user", voiceId: photo ? undefined : id, photoId: photo ? id : undefined,
      createdAt: row.createdAt, text: row.userMessage,
    } };
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
