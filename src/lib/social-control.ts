import {randomUUID} from "node:crypto";
import {prisma} from "./prisma";
import {requireSocialQueueAccess} from "./social-advisor-queue";
import {disableSocialBot,enableSocialBot,socialConversation,SocialInboxError,type SocialChannel} from "./social-inbox";

type Actor={userId:string;role:string};
const key=(channel:SocialChannel,id:string)=>"desk-owner:"+channel+":"+id;

export async function assertSocialOwner(actor:Actor,channel:SocialChannel,id:string) {
  const current=await prisma.advisorTool.findUnique({where:{id:key(channel,id)},select:{ownerId:true}});
  if(current?.ownerId!==actor.userId)throw new SocialInboxError("Toma el chat antes de responder.",409);
  const {conversation}=await socialConversation(id,channel);
  if(conversation.botEnabled!==false)throw new SocialInboxError("Superbot sigue activo. Actualiza el chat.",409);
}

export async function controlSocial(actor:Actor,channel:SocialChannel,id:string,action:"read"|"take"|"resume"){
  await requireSocialQueueAccess(actor,channel,id);
  const token=key(channel,id);
  if(action==="read"){
    const row=await prisma.advisorTool.findUnique({where:{id:token}});
    return {mine:row?.ownerId===actor.userId,other:!!row&&row.ownerId!==actor.userId};
  }
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${token},0))`;
    if(channel==="messenger" && actor.role!=="ADMIN"){
      const [queue]=await tx.$queryRaw<{advisorId:string}[]>`SELECT "advisorId" FROM "SocialAdvisorQueue" WHERE channel='messenger' AND "conversationId"=${id} FOR UPDATE`;
      if(queue?.advisorId!==actor.userId)throw new SocialInboxError("La asignación cambió.",409);
    }
    const previous=await tx.advisorTool.findUnique({where:{id:token}});
    if(previous && previous.ownerId!==actor.userId && actor.role!=="ADMIN")
      throw new SocialInboxError("Otra persona tomó este chat.",409);
    const resume=action==="resume";
    if(resume && previous?.ownerId!==actor.userId && actor.role!=="ADMIN")
      throw new SocialInboxError("Solo puedes devolver tus chats.",409);
    const {conversation}=await socialConversation(id,channel);
    if(conversation.botEnabled!==resume){
      await (resume?enableSocialBot:disableSocialBot)(channel,id,randomUUID());
      const check=await socialConversation(id,channel);
      if(check.conversation.botEnabled!==resume)throw new SocialInboxError("El canal aún no confirmó el cambio. Actualiza la conversación.",409);
    }
    if(resume)await tx.advisorTool.deleteMany({where:{id:token}});
    else await tx.advisorTool.upsert({
      where:{id:token},update:{ownerId:actor.userId},
      create:{id:token,ownerId:actor.userId,kind:"desk-owner",label:"Atención manual",body:"",channel,conversationId:id},
    });
    await tx.socialAdvisorQueue.updateMany({where:{channel,conversationId:id},data:{botEnabled:resume}});
    return {mine:!resume,other:false,botEnabled:resume};
  },{timeout:24000});
}
