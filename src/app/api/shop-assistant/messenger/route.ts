import { setTimeout } from "node:timers/promises";
import { after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { receiptKey } from "@/lib/astra-collection";
import { attachmentInquiry, greetingInquiry, messengerFirstName } from "@/lib/messenger-inquiry";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { socialConversation } from "@/lib/social-inbox";
import { readMessengerLink, messengerVisitIntent, sendMessengerWelcome } from "@/lib/web-messenger-entry";

const input=z.object({token:z.string().uuid(),sessionId:z.string().uuid()}).strict();
const headers={"Cache-Control":"private, no-store"};
const status=(code:number)=>new Response(null,{status:code,headers});

export async function POST(request:Request) {
  if (request.headers.get("sec-fetch-site")==="cross-site") return status(403);
  const parsed=input.safeParse(await request.json().catch(()=>null));
  if (!parsed.success) return status(400);
  const {token,sessionId}=parsed.data;
  try {
    const link = await readMessengerLink(token);
    if (!link) return status(410);
    const { question } = link;
    const id = "messenger-" + receiptKey(token, sessionId);
    const contact = await prisma.shopAssistantLog.findFirst({
      where:{sessionId,intent:"web-contact"},select:{id:true},
    });
    if (!contact) {
      let firstName = messengerFirstName({firstName:link.firstName});
      if (!firstName) {
        const source = await socialConversation(link.conversationId,"messenger",AbortSignal.timeout(3000)).catch(() => null);
        firstName = messengerFirstName(source?.conversation.contact);
      }
      if (!firstName) return status(409);
      await createShopAssistantLog({
        sessionId, userMessage: "", messengerImportId: "contact-" + id,
      },{name:firstName,phone:null});
    }
    if ([greetingInquiry, attachmentInquiry].includes(question)) {
      await prisma.shopAssistantLog.createMany({
        data: [{ id, sessionId, userMessage: "", intent: messengerVisitIntent }], skipDuplicates: true,
      });
      if (process.env.SUPER_BOT_LIVE_AI_ENABLED === "true") after(async () => {
        await setTimeout(3000);
        await sendMessengerWelcome(sessionId).catch(() => console.warn("web_messenger_welcome_unavailable"));
      });
      return status(204);
    }

    // A transferred question uses the same inbox, catalog and photos as a web message.
    await createShopAssistantLog({
      sessionId, userMessage: question, messengerImportId: id,
    });
    return status(204);
  }catch{ return status(503); }
}
