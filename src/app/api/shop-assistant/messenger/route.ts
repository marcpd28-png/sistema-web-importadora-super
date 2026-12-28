import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { receiptKey } from "@/lib/astra-collection";
import { greetMessengerReply, messengerFirstName } from "@/lib/messenger-inquiry";
import { messengerWebAnswer } from "@/lib/messenger-web-answer";
import { syncWebTurn, webIdentity } from "@/lib/web-inbox";
import { notifyWebChat } from "@/lib/web-chat";

const input=z.object({token:z.string().uuid(),sessionId:z.string().uuid()}).strict();
const headers={"Cache-Control":"private, no-store"};
const status=(code:number)=>new Response(null,{status:code,headers});

export async function POST(request:Request) {
  if (request.headers.get("sec-fetch-site")==="cross-site") return status(403);
  const parsed=input.safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return status(400);
  const {token,sessionId}=parsed.data;
  const id="messenger-"+receiptKey(token,sessionId);
  try {
    const link=await prisma.astraCheckout.findFirst({where:{id:token,channel:"MESSENGER",kind:"messenger-link",
      createdAt:{gte:new Date(Date.now()-7*86400000)}},select:{payload:true}});
    const payload=z.object({question:z.string().min(1).max(500), firstName:z.string().optional()}).safeParse(link?.payload);
    if (!payload.success) return status(410);
    if (await prisma.shopAssistantLog.findUnique({where:{id},select:{id:true}})) return status(204);
    const question=payload.data.question;
    const answer=await messengerWebAnswer(question);
    const firstName = messengerFirstName({firstName:payload.data.firstName});
    const reply = {...answer, text:greetMessengerReply(answer.text, firstName)};
    const conversationId=webIdentity(sessionId,"").conversationId;
    await prisma.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId},0))`;
      if(await tx.shopAssistantLog.findUnique({where:{id},select:{id:true}}))return;
      const row=await tx.shopAssistantLog.create({data:{id,sessionId,userMessage:question,finalReply:reply.text,
        intent:"messenger-continuation",productsCount:reply.products?.length||0, productIds:reply.products?.map(p=>p.id).join(","),
        replyPayload:JSON.parse(JSON.stringify(reply)) as Prisma.InputJsonObject}});
      await syncWebTurn(tx,row);
    });
    notifyWebChat(conversationId);
    return status(204);
  }catch{ return status(503); }
}
