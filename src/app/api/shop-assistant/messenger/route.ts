import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { receiptKey } from "@/lib/astra-collection";
import { attachmentInquiry, greetingInquiry } from "@/lib/messenger-inquiry";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";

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
      createdAt:{gte:new Date(Date.now()-7*86400000)}},select:{payload:true}});
    if (!link) return status(410);
    const payload=z.object({question:z.string().trim().min(1).max(500)}).safeParse(link.payload);
    if (!payload.success || [greetingInquiry,attachmentInquiry].includes(payload.data.question)) return status(204);

    // A transferred question uses the same inbox, catalog and photos as a web message.
    await createShopAssistantLog({
      sessionId, userMessage:payload.data.question, messengerImportId:"messenger-"+receiptKey(token,sessionId),
    });
    return status(204);
  }catch{ return status(503); }
}
