import { z } from "zod";
import { defaults, policySchema } from "./astra-policy";
import { prisma } from "./prisma";
import { webFirstName, webWelcome } from "./web-assistant-shortcuts";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { webIdentity } from "./web-inbox";

export const messengerVisitIntent = "messenger-visit";

export async function readMessengerLink(token: string) {
  const link = await prisma.astraCheckout.findFirst({
    where: { id: token, channel: "MESSENGER", kind: "messenger-link",
      createdAt: { gte: new Date(Date.now() - 7 * 86400000) } },
    select: { payload: true, conversationId: true },
  });
  if (!link) return null;
  const payload = z.object({ question: z.string().trim().min(1).max(500), firstName: z.string().optional() })
    .safeParse(link.payload);
  return payload.success ? { ...payload.data, conversationId: link.conversationId } : null;
}

export async function sendMessengerWelcome(sessionId: string) {
  if (process.env.SUPER_BOT_LIVE_AI_ENABLED !== "true") return false;
  const { conversationId: id, code } = webIdentity(sessionId, "");
  const sent = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    const state = await lockWebChat(tx, id);
    if (!state?.botEnabled || state.assignedUserId || state.status === "CERRADO") return false;
    const [channel, settings, revision, visit, contact, realTurn, answered, conversation] = await Promise.all([
      tx.astraDeliveryChannel.findUnique({ where: { channel: "WEB" }, select: { enabledFrom: true } }),
      tx.storeSettings.findUnique({ where: { id: 1 }, select: { botMasterSwitch: true } }),
      tx.astraPolicy.findFirst({ where: { channel: "WEB" }, orderBy: { revision: "desc" } }),
      tx.shopAssistantLog.findFirst({ where: { sessionId, intent: messengerVisitIntent }, select: { id: true } }),
      tx.shopAssistantLog.findFirst({ where: { sessionId, intent: "web-contact" }, select: { id: true } }),
      tx.shopAssistantLog.findFirst({
        where: { sessionId, OR: [{ intent: null }, { intent: { notIn: ["web-contact", messengerVisitIntent] } }] },
        select: { id: true },
      }),
      tx.chatMessage.findFirst({
        where: { conversationId: id, direction: "OUTBOUND", OR: [{ status: null }, { status: { in: ["sent", "read"] } }] },
        select: { id: true },
      }),
      tx.conversation.findUnique({ where: { id }, select: { contact: { select: { name: true } } } }),
    ]);
    const policy = revision ? policySchema.safeParse(revision.config).data : defaults;
    if (!channel?.enabledFrom || +channel.enabledFrom > Date.now() || !settings?.botMasterSwitch ||
        !policy?.enabled || !visit || !contact || realTurn || answered || !conversation) return false;
    const firstName = webFirstName(conversation.contact.name, code);
    const messageId = "astra-web-welcome-" + id;
    const createdAt = new Date();
    await tx.chatMessage.create({
      data: { id: messageId, externalMessageId: messageId, conversationId: id, direction: "OUTBOUND",
        senderType: "BOT", messageType: "TEXT", status: "sent", createdAt, metadata: { astra: true },
        content: webWelcome(firstName) },
    });
    await tx.conversation.update({
      where: { id }, data: { status: "ESPERANDO_CLIENTE", unreadCount: 0, lastMessageAt: createdAt },
    });
    return true;
  });
  if (sent) notifyWebChat(id);
  return sent;
}
