import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "./prisma";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { syncWebTurn, webIdentity } from "./web-inbox";

const field = z
  .string()
  .trim()
  .min(2)
  .max(96)
  .regex(/^[\p{L}\p{N} .#/_-]+$/u);
export const afterSalesInput = z
  .object({
    sessionId: z.string().uuid(),
    requestId: z.string().uuid(),
    product: field,
    receipt: field,
    fault: z
      .string()
      .trim()
      .min(8)
      .max(500)
      .refine((s) => !/@|https?:|www\./i.test(s)),
    action: z.enum(["Revisión", "Cambio"]),
  })
  .strict();

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const caseNumber = (id: string) => "PV-" + id.slice(-12).toUpperCase();

export async function caseStatus(sessionId: string) {
  const { conversationId } = webIdentity(sessionId, "");
  const last = await prisma.shopAssistantLog.findFirst({
    where: { sessionId, intent: "web-after-sales" },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true },
  });
  if (!last) return null;
  const current = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { assignedUserId: true } });
  const response = await prisma.chatMessage.findFirst({
    where: { conversationId, createdAt: { gte: last.createdAt }, direction: "OUTBOUND", senderType: "AGENT", status: "sent" },
    select: { id: true },
  });
  return {
    number: caseNumber(last.id),
    status: response ? "Hay una respuesta en tu chat" : current?.assignedUserId ? "En atención" : "Registrado",
  };
}

export async function openAfterSales(input: z.infer<typeof afterSalesInput>, buyerId?: string) {
  const { sessionId, requestId, product, receipt, action, fault } = afterSalesInput.parse(input);
  const { conversationId } = webIdentity(sessionId, "");
  const id = "case-" + hash(conversationId + ":" + requestId);
  const number = caseNumber(id);
  const fingerprint = hash(JSON.stringify([product, receipt, action, fault]));
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
    const state = await lockWebChat(tx, conversationId);
    const prior = await tx.shopAssistantLog.findUnique({ where: { id }, select: { sessionId: true, replyPayload: true } });
    if (prior) {
      if (
        prior.sessionId !== sessionId ||
        (prior.replyPayload as { fingerprint?: string } | null)?.fingerprint !== fingerprint
      )
        return null;
      return { number };
    }
    // A receipt number or a chat token alone never proves ownership of a paid order.
    const order = buyerId
      ? await tx.order.findFirst({
          where: {
            isTest: false,
            userId: buyerId,
            orderNumber: receipt,
            status: { in: ["PAID", "SHIPPED", "DELIVERED"] },
            items: { some: { code: { equals: product, mode: "insensitive" } } },
          },
          select: { id: true },
        })
      : null;
    const userMessage = [
      "Posventa · " + number + " · Solicitud de " + action.toLocaleLowerCase("es-PE"),
      "Producto " + product,
      "Referencia " + receipt,
      "Falla reportada · " + fault.replace(/\s+/g, " "),
      order ? "Compra web verificada en la cuenta." : "Compra pendiente de verificación.",
      "Pendiente de evaluación técnica.",
    ].join("\n");
    const row = await tx.shopAssistantLog.create({
      data: { id, sessionId, intent: "web-after-sales", userMessage, replyPayload: { fingerprint, verified: !!order } },
    });
    await syncWebTurn(tx, row);
    await tx.conversation.update({
      where: { id: conversationId },
      data: { botEnabled: false, status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR" },
    });
    return { number };
  });
  if (result) notifyWebChat(conversationId);
  return result;
}
