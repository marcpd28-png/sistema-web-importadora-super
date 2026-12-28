import { setTimeout } from "node:timers/promises";
import { after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { receiptKey } from "@/lib/astra-collection";
import { attachmentInquiry, greetingInquiry } from "@/lib/messenger-inquiry";
import { createShopAssistantLog } from "@/lib/shop-assistant-log";
import { activeWebContact } from "@/lib/web-inbox";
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
    if (!await activeWebContact(prisma, sessionId)) return status(409);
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
