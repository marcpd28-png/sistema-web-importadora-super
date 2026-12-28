import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { receiptKey } from "@/lib/astra-collection";
import { attachmentInquiry, greetingInquiry, messengerFirstName } from "@/lib/messenger-inquiry";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { socialConversation } from "@/lib/social-inbox";

const input=z.object({token:z.string().uuid(),sessionId:z.string().uuid()}).strict();
const headers={"Cache-Control":"private, no-store"};
const status=(code:number)=>new Response(null,{status:code,headers});

export async function POST(request:Request) {
  if (request.headers.get("sec-fetch-site")==="cross-site") return status(403);
  const parsed=input.safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return status(400);
  const {token,sessionId}=parsed.data;
  try {
    const link=await prisma.astraCheckout.findFirst({where:{id:token,channel:"MESSENGER",kind:"messenger-link",
      createdAt:{gte:new Date(Date.now()-7*86400000)}},select:{payload:true,conversationId:true}});
    if (!link) return status(410);
    const payload=z.object({question:z.string().trim().min(1).max(500),firstName:z.string().optional()}).safeParse(link.payload);
    if (!payload.success) return status(410);
    const importId = "messenger-" + receiptKey(token,sessionId);
    const contact = await prisma.shopAssistantLog.findFirst({
      where:{sessionId,intent:"web-contact"},select:{id:true},
    });
    if (!contact) {
      let firstName = messengerFirstName({firstName:payload.data.firstName});
      if (!firstName) {
        const source = await socialConversation(link.conversationId,"messenger",AbortSignal.timeout(3000)).catch(() => null);
        firstName = messengerFirstName(source?.conversation.contact);
      }
      if (!firstName) return status(409);
      await createShopAssistantLog({
        sessionId, userMessage:"Compartí mis datos de contacto.", messengerImportId:"contact-"+importId,
      },{name:firstName,phone:null});
    }
    if ([greetingInquiry,attachmentInquiry].includes(payload.data.question)) return status(204);

    // A transferred question uses the same inbox, catalog and photos as a web message.
    await createShopAssistantLog({
      sessionId, userMessage:payload.data.question, messengerImportId:importId,
    });
    return status(204);
  }catch{ return status(503); }
}
