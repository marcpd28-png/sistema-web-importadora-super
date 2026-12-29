import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { incompleteAction } from "./managed-orders";
import { paymentNotice } from "./astra-wallet";
import { chatOrderCode, chatOrderReferences } from "./chat-order-code";

export type ProofPart = { attachmentId: string; kind: "IMAGE" | "PDF" };
export type Incoming = {
  channel: "WEB" | "MESSENGER" | "WHATSAPP";
  conversationId: string;
  messageId: string;
  text: string;
  receivedAt: Date;
  files: ProofPart[];
};
export const receiptKey = (...key: string[]) => createHash("sha256").update(JSON.stringify(key)).digest("hex");

export async function collectProof(tx: Prisma.TransactionClient, input: Incoming) {
  const { channel, conversationId, messageId, text, receivedAt, files } = input;
  const chat = { channel, conversationId };
  const notice = paymentNotice(text);
  const references = chatOrderReferences(text);
  const number = references.length === 1 ? references[0] : undefined;
  const labeled = /\b(?:voucher|comprobante|yape|plin|abono|pague|dep[oó]sito|transferencia)\b/i.test(
    text.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
  );
  if (!notice && !files.length) return;
  if (
    !notice &&
    !labeled &&
    text &&
    !chatOrderCode.test(text.trim().toUpperCase().replace(/[.!]$/,"")) &&
    !/^(?:Imagen|Foto de producto|Documento|[^/]+\.pdf|aqu[ií] est[aá]|listo|enviado|(?:aqu[ií] (?:est[aá]|va) )?(?:el |lo )?(?:saldo|resto|faltante|que faltaba|que falta)|ah[ií] va)[.!]?$/i.test(
      text.trim(),
    )
  )
    return;
  const recent = { gte: new Date(+receivedAt - 86400000), lte: receivedAt };
  const sales = await tx.astraSale.findMany({
    where: {
      ...chat,
      ...(number ? { order: { orderNumber: number }, createdAt: { lte: receivedAt } } :
        { createdAt: recent, ...(channel==="WEB"?{order:{isTest:false}}:{}) }),
    },
    select: {
      orderId: true,
      order: { select: { orderNumber: true, status: true, isTest: true, currencySymbol: true } },
      paymentReportedAt: true,
    },
    take: 2,
  });
  const one = sales.length === 1 && references.length < 2 ? sales[0] : null;
  const pending =
    one && one.order.status === "PENDING" && one.order.currencySymbol === "PEN" && !one.order.isTest ? one : null;
  if (!pending && (!files.length || !labeled) && sales.length < 2)
    return one && (notice || labeled)
      ? { text: "Ese pedido ya no está pendiente de pago. No repitas el abono." }
      : undefined;
  let newProof = false;
  if (files.length) {
    const inserted = await tx.astraProof.createMany({
      skipDuplicates: true,
      data: files.map((file) => ({
        ...chat,
        messageId,
        ...file,
        receivedAt,
        id: receiptKey(channel, conversationId, messageId, file.attachmentId),
        orderId: pending?.orderId ?? null,
      })),
    });
    newProof = inserted.count > 0;
  }
  if (!pending)
    return { text: "Para ubicar tu abono, escribe «Ya pagué» seguido del código de tu pedido que aparece en el chat. No vuelvas a pagar." };
  if (number && notice && !files.length) {
    // Bind only the still-unmatched file immediately preceding the answer in this chat.
    const unlinked = await tx.astraProof.findMany({
      where: { ...chat, orderId: null, receivedAt: { gte: new Date(+receivedAt - 600000), lt: receivedAt } },
      take: 2,
    });
    if (unlinked.length === 1 && (channel!=="WEB" || (await tx.chatMessage.findFirst({
      where:{conversationId,direction:"INBOUND",senderType:"CUSTOMER",createdAt:{lt:receivedAt}},
      orderBy:[{createdAt:"desc"},{id:"desc"}],select:{id:true}
    }))?.id===unlinked[0].messageId))
      newProof = (await tx.astraProof.updateMany({
        where: { id: unlinked[0].id, orderId: null },
        data: { orderId: pending.orderId },
      })).count > 0;
  }
  // Only a newly attached proof reopens the notice, never a webhook replay.
  if (newProof && pending.paymentReportedAt) {
    await tx.orderReview.updateMany({
      where: { orderId: pending.orderId, action: incompleteAction, createdAt: { lt: receivedAt } },
      data: { action: "INCOMPLETE_NEW_PROOF" },
    });
  }
  if(notice?.method && pending.paymentReportedAt) await tx.astraSale.updateMany({where:{...chat,orderId:pending.orderId,
    reportedMethod:null,settlementKey:null,confirmedAt:null,order:{status:"PENDING"}},data:{reportedMethod:notice.method}});
  await tx.astraSale.updateMany({
    where: {
      ...chat,
      orderId: pending.orderId,
      confirmedAt: null,
      settlementKey: null,
      paymentReportedAt: null,
      order: { status: "PENDING" },
    },
    data: { paymentReportedAt: receivedAt, reportedMethod: notice?.method ?? null },
  });
  return {
    text: files.length
      ? "📎 Recibí tu archivo del pedido " + pending.order.orderNumber + ". El equipo verificará el abono en la cuenta."
      : "Recibí tu aviso del pedido " + pending.order.orderNumber + ". El equipo verificará el abono en la cuenta. No repitas el mismo abono.",
    orderId: pending.orderId,
  };
}
