import "server-only";
import {flagPickup} from "./astra-pickup-shipping";

import {cartonRequest} from "./astra-commerce";
import {webHandoff} from "./astra-handoff";
import { prisma } from "@/lib/prisma";
import { customerReplyTarget, lockWebChat, notifyWebChat } from "./web-chat";
import { registerPaymentNotice } from "./astra-payment-review";
import { confirmFromChat } from "./web-order-service";
import { webFirstName, webWelcome } from "./web-assistant-shortcuts";
import { webIdentity, syncWebTurn, webContactLogId, withoutLegacyWebContact, type WebContact } from "./web-inbox";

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
      const imported = await tx.shopAssistantLog.findUnique({where:{id:messengerImportId},select:{createdAt:true}});
      if (imported) return {answered:false,queued:false,createdAt:imported.createdAt};
    }
    const state = id ? await lockWebChat(tx, id) : null;
    const replyTo = id && input.replyToMessageId ? await customerReplyTarget(tx, id, input.replyToMessageId) : undefined;
    const auto = id && !state?.assignedUserId && (!state || state.botEnabled)
      ? !!(await tx.astraDeliveryChannel.findUnique({where:{channel:"WEB"}}))?.enabledFrom : false;
    const privateContact = id && contact ? webContactLogId(id) : undefined;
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
    if (id && contact) {
      // A registration is private. Persist one immediate greeting for the customer
      // and the inbox without queueing a synthetic inbound turn for Astra.
      if (state && (state.assignedUserId || state.status === "CERRADO" ||
          await tx.chatMessage.findFirst({ where: { conversationId: id, ...withoutLegacyWebContact }, select: { id: true } }))) {
        return { answered: false, queued: false, createdAt: row.createdAt };
      }
      const messageId = "astra-web-welcome-" + id;
      const createdAt = new Date();
      await tx.chatMessage.create({ data: {
        id: messageId, externalMessageId: messageId, conversationId: id,
        direction: "OUTBOUND", senderType: "BOT", messageType: "TEXT", status: "sent",
        content: webWelcome(webFirstName(contact.name)), createdAt, metadata: { astra: true },
      } });
      await tx.conversation.update({ where: { id }, data: {
        botEnabled: auto, status: "ESPERANDO_CLIENTE", lastMessageAt: createdAt, unreadCount: 0,
      } });
      return { answered: true, queued: true, createdAt };
    }
    if (id && !input.productQuestionCode && !input.galleryCodes) await registerPaymentNotice(tx, id, row.userMessage, row.createdAt);
    if (input.productContextCode || input.contextCategorySlug || input.productQuestionCode || input.galleryCodes) {
      await tx.chatMessage.update({ where: { id: "shop:" + row.id + ":0" }, data: {
        metadata: input.galleryCodes ? {galleryCodes:input.galleryCodes} : input.productQuestionCode ? {productQuestionCode:input.productQuestionCode} :
          { productContextCode: input.productContextCode, contextCategorySlug: input.contextCategorySlug },
      } });
    }
    if (id) await tx.conversation.update({
      where: { id }, data: { status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR", botEnabled: auto },
    });
    if(input.productQuestionCode || input.galleryCodes)return {answered:false,queued:!state?.assignedUserId,createdAt:row.createdAt};
    if(id&&await flagPickup(tx,{channel:"WEB",conversationId:id},row.userMessage,row.createdAt))
      return {answered:false,queued:true,createdAt:row.createdAt};
    if(id && cartonRequest(row.userMessage)) await webHandoff(tx,id,row.id,auto);
    else if (id && auto && !messengerImportId) await confirmFromChat(tx, id, row.userMessage, row.createdAt);
    return { answered: false, queued: !state?.assignedUserId, createdAt: row.createdAt };
  });
  if (id && result.queued) notifyWebChat(id);
  return result;
}
