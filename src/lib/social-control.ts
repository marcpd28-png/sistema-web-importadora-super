import { assignOpenWork, hasPendingWork, pendingWorkMessage } from "./shared-attention";
import { notifySharedQueue } from "./advisor-transfer-events";
import {randomUUID} from "node:crypto";
import {prisma} from "./prisma";
import {requireSocialQueueAccess} from "./social-advisor-queue";
import {setDeskAutomation,socialConversation,SocialInboxError,type SocialChannel} from "./social-inbox";

type Actor={userId:string;role:string};
const key=(channel:SocialChannel,id:string)=>"desk-owner:"+channel+":"+id;

export function assertSocialOwner(actor:Actor,channel:SocialChannel,id:string) {
  return requireManualChat(actor,channel,id,false);
}

export function assertSocialResponder(actor:Actor,channel:SocialChannel,id:string) {
  return requireManualChat(actor,channel,id,actor.role==="ADMIN");
}

async function requireManualChat(actor:Actor,channel:SocialChannel,id:string,allowShared:boolean) {
  const queue = await prisma.socialAdvisorQueue.findUnique({
    where: { channel_conversationId: { channel, conversationId: id } }, select: { advisorId: true },
  });
  if (!queue?.advisorId || (!allowShared && queue.advisorId !== actor.userId)) throw new SocialInboxError("Toma el chat antes de responder.", 409);
  const current=await prisma.advisorTool.findUnique({where:{id:key(channel,id)},select:{ownerId:true}});
  if(current?.ownerId!==queue.advisorId)throw new SocialInboxError("Toma el chat antes de responder.",409);
  const {conversation}=await socialConversation(id,channel);
  if(conversation.botEnabled!==false)throw new SocialInboxError("Superbot sigue activo. Actualiza el chat.",409);
  return conversation;
}

export async function controlSocial(actor:Actor,channel:SocialChannel,id:string,action:"read"|"take"|"resume"|"finish"){
  const token=key(channel,id);
  if(action==="read"){
    await requireSocialQueueAccess(actor,channel,id);
    const row=await prisma.advisorTool.findUnique({where:{id:token}});
    return {mine:row?.ownerId===actor.userId,other:!!row&&row.ownerId!==actor.userId};
  }
  const result = await prisma.$transaction(async tx => {
    const [queue] = await tx.$queryRaw<{advisorId: string | null; botEnabled: boolean}[]>`
      SELECT "advisorId", "botEnabled" FROM "SocialAdvisorQueue"
      WHERE channel=${channel} AND "conversationId"=${id} FOR UPDATE`;
    if (!queue) throw new SocialInboxError("Actualiza la bandeja para acceder a este chat.", 409);
    const previous = await tx.advisorTool.findUnique({ where: { id: token } });
    if (action === "take" && actor.role === "ADMIN" && queue.advisorId && queue.advisorId !== actor.userId &&
        previous?.ownerId === queue.advisorId && !queue.botEnabled) {
      return { mine: false, other: true, botEnabled: false };
    }
    if ((queue.advisorId && queue.advisorId !== actor.userId) || (previous && previous.ownerId !== actor.userId))
      throw new SocialInboxError("Otra persona tomó este chat.", 409);
    const take = action === "take";
    const resume = action === "resume";
    if (!take && (queue.advisorId !== actor.userId || previous?.ownerId !== actor.userId))
      throw new SocialInboxError("Solo puedes finalizar tus chats.", 409);
    if (action === "finish" && channel === "messenger" && await hasPendingWork(tx, "MESSENGER", id))
      throw new SocialInboxError(pendingWorkMessage, 409);

    const advisorId = take ? actor.userId : null;
    if (!take) await tx.advisorTool.deleteMany({ where: { id: token } });
    else await tx.advisorTool.upsert({
      where: { id: token }, update: { ownerId: actor.userId },
      create: { id: token, ownerId: actor.userId, kind: "desk-owner", label: "Atención manual", body: "", channel, conversationId: id },
    });
    await tx.socialAdvisorQueue.update({
      where: { channel_conversationId: { channel, conversationId: id } },
      data: { advisorId, assignedAt: take ? new Date() : null, botEnabled: resume },
    });
    if (channel === "messenger") await assignOpenWork(tx, "MESSENGER", [id], advisorId);
    // Keep the local claim provisional until the provider confirms bot control.
    await setDeskAutomation(channel, id, resume, randomUUID());
    return { mine: take, other: false, botEnabled: resume };
  },{timeout:24000});
  if (!result.other) notifySharedQueue(channel);
  return result;
}
