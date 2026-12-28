import "server-only";
import {flagPickup} from "./astra-pickup-shipping";

import {cartonRequest} from "./astra-commerce";
import {webHandoff} from "./astra-handoff";
import { prisma } from "@/lib/prisma";
import { customerReplyTarget, lockWebChat, notifyWebChat } from "./web-chat";
import { registerPaymentNotice } from "./astra-payment-review";
import { confirmFromChat } from "./web-order-service";
import { webIdentity, syncWebTurn, webContactLogId, type WebContact } from "./web-inbox";

type CreateShopAssistantLogInput = {
  sessionId?: string | null;
  userMessage: string;
  replyToMessageId?: string;
  productContextCode?: string | null;
  contextCategorySlug?: string | null;
  productQuestionCode?: string;
  galleryCodes?: string[];
  messengerImportId?: string;
  // Legacy callers may pass an answer, but human review always takes precedence.
  finalReply?: string | null;
  intent?: string | null;
};

export async function createShopAssistantLog(input: CreateShopAssistantLogInput, contact?: WebContact) {
  const id = input.sessionId ? webIdentity(input.sessionId, "").conversationId : null;
  const { messengerImportId } = input;
  const result = await prisma.$transaction(async tx => {
    // Serialize first-contact creation too. Never hold locks during inference.
    if (id) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    if (messengerImportId) {
      const imported = contact
        ? await tx.shopAssistantLog.findFirst({where:{sessionId:input.sessionId,intent:"web-contact"},select:{createdAt:true}})
        : await tx.shopAssistantLog.findUnique({where:{id:messengerImportId},select:{createdAt:true}});
      if (imported) return {answered:false,queued:false,createdAt:imported.createdAt};
    }
    const state = id ? await lockWebChat(tx, id) : null;
    const replyTo = id && input.replyToMessageId ? await customerReplyTarget(tx, id, input.replyToMessageId) : undefined;
    const auto = id && !state?.assignedUserId && (!state || state.botEnabled)
      ? !!(await tx.astraDeliveryChannel.findUnique({where:{channel:"WEB"}}))?.enabledFrom : false;
    const privateContact = id && contact && !input.userMessage ? webContactLogId(id) : undefined;
    const row = privateContact ? await tx.shopAssistantLog.upsert({
      where: { id: privateContact },
      create: { id: privateContact, sessionId: input.sessionId, userMessage: "", intent: "web-contact" },
      update: {},
    }) : await tx.shopAssistantLog.create({ data: {
      id: messengerImportId, createdAt: new Date(), sessionId: input.sessionId, userMessage: input.userMessage,
      ...(replyTo ? { replyPayload: { replyTo } } : {}),
      intent: contact ? "web-contact" : auto ? "web-astra" : "web-human",
    } });
    await syncWebTurn(tx, row, { contact, customerText: contact ? undefined : row.userMessage });
    if (privateContact && state) return { answered: false, queued: true, createdAt: row.createdAt };
    if (id && !contact && !input.productQuestionCode && !input.galleryCodes) await registerPaymentNotice(tx, id, row.userMessage, row.createdAt);
    if (input.productContextCode || input.contextCategorySlug || input.productQuestionCode || input.galleryCodes) {
      await tx.chatMessage.update({ where: { id: "shop:" + row.id + ":0" }, data: {
        metadata: input.galleryCodes ? {galleryCodes:input.galleryCodes} : input.productQuestionCode ? {productQuestionCode:input.productQuestionCode} :
          { productContextCode: input.productContextCode, contextCategorySlug: input.contextCategorySlug },
      } });
    }
    // The initial name/phone form is not an unanswered sales question.
    const welcome = contact && !state && auto && process.env.SUPER_BOT_LIVE_AI_ENABLED === "true" &&
      (await tx.storeSettings.findUnique({where:{id:1},select:{botMasterSwitch:true}}))?.botMasterSwitch;
    if (id) await tx.conversation.update({
      where: { id }, data: { status: state?.assignedUserId ? "ATENDIENDO" : welcome ? "ESPERANDO_CLIENTE" : "REQUIERE_ASESOR",
        botEnabled: auto, ...(welcome ? {unreadCount:0} : {}) },
    });
    if(input.productQuestionCode || input.galleryCodes)return {answered:false,queued:!state?.assignedUserId,createdAt:row.createdAt};
    if(id&&!contact&&await flagPickup(tx,{channel:"WEB",conversationId:id},row.userMessage,row.createdAt))
      return {answered:false,queued:true,createdAt:row.createdAt};
    if(id && !contact && cartonRequest(row.userMessage)) await webHandoff(tx,id,row.id,auto);
    else if (id && auto && !contact && !messengerImportId) await confirmFromChat(tx, id, row.userMessage, row.createdAt);
    return { answered: false, queued: !state?.assignedUserId, createdAt: row.createdAt };
  });
  if (id && result.queued) notifyWebChat(id);
  return result;
}
