import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { receiptKey } from "./astra-collection";
import { lockWebChat } from "./web-chat";

export const paymentChannel = z.enum(["WEB","MESSENGER","WHATSAPP"]);
export type PaymentChannel = z.infer<typeof paymentChannel>;

export async function ownsPaymentChat(tx: Prisma.TransactionClient, channel: PaymentChannel,
  conversationId: string, actorId: string, lock = false) {
  if (channel === "MESSENGER") {
    if (lock) await tx.$queryRaw`SELECT "advisorId" FROM "SocialAdvisorQueue"
      WHERE channel='messenger' AND "conversationId"=${conversationId} FOR UPDATE`;
    const queue = await tx.socialAdvisorQueue.findUnique({
      where:{channel_conversationId:{channel:"messenger",conversationId}},select:{advisorId:true}
    });
    return queue?.advisorId === actorId;
  }
  if (lock && channel === "WHATSAPP")
    await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id=${conversationId} AND channel='WHATSAPP' FOR UPDATE`;
  const chat = lock && channel === "WEB" ? await lockWebChat(tx,conversationId) :
    await tx.conversation.findFirst({where:{id:conversationId,channel},select:{assignedUserId:true,status:true,botEnabled:true}});
  return chat?.assignedUserId === actorId && (channel === "WEB"
    ? !chat.botEnabled && chat.status === "ATENDIENDO" : chat.status !== "CERRADO");
}

export async function validPaymentProof(tx: Prisma.TransactionClient, channel: PaymentChannel,
  conversationId: string, orderId: string, id: string) {
  const proof = await tx.astraProof.findFirst({where:{id,orderId,channel,conversationId},
    select:{kind:true,messageId:true,attachmentId:true}});
  if (!proof || !["IMAGE","PDF"].includes(proof.kind) ||
      id !== receiptKey(channel,conversationId,proof.messageId,proof.attachmentId)) return false;
  if (channel === "MESSENGER") return !!proof.messageId && !!proof.attachmentId;
  if (channel === "WEB" && (proof.kind !== "IMAGE" || !/^shop:photo-[a-f0-9]{64}:0$/.test(proof.messageId))) return false;
  const msg = await tx.chatMessage.findFirst({where:{id:proof.messageId,conversationId,senderType:"CUSTOMER",
    direction:"INBOUND",messageType:proof.kind==="IMAGE"?"IMAGE":"DOCUMENT",
    OR:[{status:null},{status:{notIn:["deleted","failed"]}}]},select:{mediaUrl:true,metadata:true}});
  if (!msg || channel==="WEB") return !!msg;
  return !!msg.mediaUrl && (proof.kind==="IMAGE" || /\.pdf$/i.test(String((msg.metadata as {fileName?:string}|null)?.fileName)));
}
