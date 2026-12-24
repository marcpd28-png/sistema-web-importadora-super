import { createHash } from "node:crypto";
import {damageAlert} from "./after-sales-card";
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
    source: z.enum(["web","messenger","whatsapp"]).default("web"),
    issue: z.enum(["power","charge","connection","damage","other"]).default("other"),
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

export function assessment(issue: string, fault:string) {
  const value=fault.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if (issue==="damage" || damageAlert(value))
    return {category:"Revisión de daños", next:"No sigas usando ni cargando el producto. El caso requiere inspección técnica."};
  if (issue==="charge" || /no carga|bateria/.test(value))
    return {category:"Carga o batería",next:"Describe si aparece el indicador de carga y qué cable utilizaste. No abras el equipo."};
  if (issue==="power" || /no enciende|no prende/.test(value))
    return {category:"Encendido",next:"Indica si se enciende algún indicador y si el problema existe desde la primera utilización."};
  if (issue==="connection" || /conect|vincul/.test(value))
    return {category:"Conexión",next:"Indica el modelo del dispositivo que intentaste conectar y el mensaje de error."};
  return {category:"Funcionamiento", next:"Describe en el chat qué función falla y desde cuándo. Guarda el comprobante."};
}

export async function caseStatus(sessionId: string) {
  const { conversationId } = webIdentity(sessionId, "");
  const last = await prisma.shopAssistantLog.findFirst({
    where: { sessionId, intent: "web-after-sales" },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, replyPayload: true },
  });
  if (!last) return null;
  const current = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { assignedUserId: true } });
  const response = await prisma.chatMessage.findFirst({
    where: { conversationId, createdAt: { gte: last.createdAt }, direction: "OUTBOUND", senderType: "AGENT", status: { in: ["sent", "read"] } },
    select: { id: true },
  });
  return {
    number: caseNumber(last.id),
    verified: (last.replyPayload as {verified?:boolean}|null)?.verified===true,
    next: (last.replyPayload as {next?:string}|null)?.next,
    status: response ? "Hay una respuesta en tu chat" : current?.assignedUserId ? "En atención" : "Registrado",
  };
}

export async function openAfterSales(input: z.input<typeof afterSalesInput>, buyerId?: string) {
  const { sessionId, requestId, product, receipt, action, fault, source, issue } = afterSalesInput.parse(input);
  const { conversationId } = webIdentity(sessionId, "");
  const id = "case-" + hash(conversationId + ":" + requestId);
  const number = caseNumber(id);
  const diagnostic = assessment(issue,fault);
  const fingerprint = hash(JSON.stringify(source==="web" && issue==="other" ? [product,receipt,action,fault] : [product, receipt, action, fault,source,issue]));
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
      const data=prior.replyPayload as {verified?:boolean; next?:string};
      return {number,verified:!!data.verified,next:data.next};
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
      "Origen "+source+" · "+diagnostic.category,
      "Producto " + product,
      "Referencia " + receipt,
      "Falla reportada · " + fault.replace(/\s+/g, " "),
      order ? "Compra web verificada en la cuenta." : "Compra pendiente de verificación.",
      "Pendiente de evaluación técnica.",
    ].join("\n");
    const row = await tx.shopAssistantLog.create({
      data: { id, sessionId, intent: "web-after-sales", userMessage, replyPayload: { fingerprint, verified: !!order, next: diagnostic.next,source,issue } },
    });
    await syncWebTurn(tx, row);
    await tx.conversation.update({
      where: { id: conversationId },
      data: { botEnabled: false, status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR" },
    });
    return { number,verified:!!order,next:diagnostic.next };
  });
  if (result) notifyWebChat(conversationId);
  return result;
}
