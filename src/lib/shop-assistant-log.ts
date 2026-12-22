import "server-only";
import {flagPickup} from "./astra-pickup-shipping";

import {cartonRequest} from "./astra-commerce";
import {webHandoff} from "./astra-handoff";
import { prisma } from "@/lib/prisma";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { registerPaymentNotice } from "./astra-payment-review";
import { confirmFromChat } from "./web-order-service";
import { webIdentity, syncWebTurn, type WebContact } from "./web-inbox";

type CreateShopAssistantLogInput = {
  sessionId?: string | null;
  userMessage: string;
  productContextCode?: string | null;
  contextCategorySlug?: string | null;
  // Legacy callers may pass an answer, but human review always takes precedence.
  finalReply?: string | null;
  intent?: string | null;
};

export async function createShopAssistantLog(input: CreateShopAssistantLogInput, contact?: WebContact) {
  const id = input.sessionId ? webIdentity(input.sessionId, "").conversationId : null;
  const result = await prisma.$transaction(async tx => {
    // Serialize first-contact creation too. Never hold locks during inference.
    if (id) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    const state = id ? await lockWebChat(tx, id) : null;
    const auto = id && !contact && !state?.assignedUserId && (!state || state.botEnabled)
      ? !!(await tx.astraDeliveryChannel.findUnique({where:{channel:"WEB"}}))?.enabledFrom : false;
    const row = await tx.shopAssistantLog.create({ data: {
      createdAt: new Date(), sessionId: input.sessionId, userMessage: input.userMessage,
      intent: contact ? "web-contact" : auto ? "web-astra" : "web-human",
    } });
    await syncWebTurn(tx, row, { contact, customerText: contact ? undefined : row.userMessage });
    if (id && !contact) await registerPaymentNotice(tx, id, row.userMessage, row.createdAt);
    if (input.productContextCode || input.contextCategorySlug) {
      await tx.chatMessage.update({ where: { id: "shop:" + row.id + ":0" }, data: {
        metadata: { productContextCode: input.productContextCode, contextCategorySlug: input.contextCategorySlug },
      } });
    }
    if (id) await tx.conversation.update({
      where: { id }, data: { status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR", botEnabled: auto },
    });
    if(id&&!contact&&await flagPickup(tx,{channel:"WEB",conversationId:id},row.userMessage,row.createdAt))
      return {answered:false,queued:true,createdAt:row.createdAt};
    if(id && !contact && cartonRequest(row.userMessage)) await webHandoff(tx,id,row.id,auto);
    else if (id && auto) await confirmFromChat(tx, id, row.userMessage, row.createdAt);
    return { answered: false, queued: !state?.assignedUserId, createdAt: row.createdAt };
  });
  if (id && result.queued) notifyWebChat(id);
  return result;
}
