import type { Prisma } from "@prisma/client";
import type { AstraChannel } from "./astra-policy";
import { cartonPrompt } from "./astra-commerce";
import {policySchema} from "./astra-policy";

type Tx = Prisma.TransactionClient;
type Request = { id: string; channel: AstraChannel; conversationId: string; name?: string } & (
  { kind: "carton" | "technical"; orderId?: undefined } | { kind: "shipping"; orderId: string; destination?:string } |
  { kind:"pickup_shipping";orderId?:string;destination:string }
);

export const deliveryReply = (number: string, known = false) =>
  "Pedido " +
  number +
  " recibido. Una asesora cotizará el envío aquí. " +
  (known ? "" : "¿En qué distrito y ciudad lo recibes? ") +
  "Espera el total antes de pagar.";

export async function queueAdvisor(tx: Tx, request: Request) {
  const { id, channel, conversationId, kind, orderId } = request;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('astra-handoff',31))`;
  const existing = await tx.astraHandoff.findFirst({
    where: { OR: [{ id }, { channel, conversationId, kind, closedAt: null, orderId: orderId ?? null }] },
  });
  // Direct sales reserves its handoff before sending the acknowledgement.
  // The same open request must still publish the waiting chat afterwards.
  if (existing && (existing.id !== id || existing.closedAt || existing.advisorId)) return;
  // Claim and release serialize on the same row. A handoff never picks a user.
  if (channel === "MESSENGER") {
    await tx.$executeRaw`SELECT 1 FROM "SocialAdvisorQueue"
      WHERE channel='messenger' AND "conversationId"=${conversationId} FOR UPDATE`;
  } else {
    await tx.$executeRaw`SELECT 1 FROM "Conversation" WHERE id=${conversationId} FOR UPDATE`;
  }
  const key = { channel: "messenger", conversationId };
  const local =
    channel !== "MESSENGER"
      ? await tx.conversation.findFirst({ where: { id: conversationId, channel } })
      : null;
  const queue =
    channel === "MESSENGER"
      ? await tx.socialAdvisorQueue.findUnique({ where: { channel_conversationId: key } })
      : null;
  const advisorId = local?.assignedUserId ?? queue?.advisorId ?? null;
  const now = new Date();
  await tx.astraHandoff.upsert({
    where: { id },
    create: { id, channel, conversationId, kind, orderId, advisorId, ...("destination" in request?{destination:request.destination}:{}) },
    update: { advisorId },
  });
  if (channel === "MESSENGER") {
    const data = {
      botEnabled: false,
      needsReply: true,
      pendingSince: queue?.pendingSince ?? now,
      lastActivityAt: now,
    };
    await tx.socialAdvisorQueue.upsert({
      where: { channel_conversationId: key },
      create: { ...key, ...data, name: request.name || "Cliente", createdAt: now },
      update: data,
    });
  } else if (local) {
    await tx.conversation.update({
      where: { id: conversationId },
      data: {
        botEnabled: false,
        status: advisorId ? "ATENDIENDO" : "REQUIERE_ASESOR",
        unreadCount: Math.max(1, local.unreadCount),
        replyPendingSince: local.replyPendingSince ?? now,
        lastMessageAt: now,
      },
    });
  }
}

export async function webHandoff(
  tx: Tx,
  conversationId: string,
  id: string,
  auto: boolean,
  order?: { id: string; number: string; destination?:string },
) {
  await queueAdvisor(tx, {
    id,
    channel: "WEB",
    conversationId,
    ...(order ? { kind: "shipping", orderId: order.id, destination:order.destination } : { kind: "carton" }),
  });
  if (!auto || process.env.SUPER_BOT_LIVE_AI_ENABLED !== "true") return;
  const settings = await tx.storeSettings.findUnique({ where: { id: 1 }, select: { botMasterSwitch: true } });
  const policy = await tx.astraPolicy.findFirst({ where: { channel: "WEB" }, orderBy: { revision: "desc" } });
  if (!settings?.botMasterSwitch || (policy && !(policy.config as { enabled?: boolean })?.enabled)) return;
  await tx.chatMessage.create({
    data: {
      id: "astra-handoff-" + id,
      conversationId,
      direction: "OUTBOUND",
      senderType: "BOT",
      messageType: "TEXT",
      status: "sent",
      metadata: { astra: true },
      content: order ? deliveryReply(order.number,!!order.destination) : cartonPrompt(policySchema.safeParse(policy?.config).data),
    },
  });
}
