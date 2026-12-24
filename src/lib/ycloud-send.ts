import {deliveryFailure} from "./ycloud-events";
import type { Conversation, ChatContact, Prisma } from "@prisma/client";
import type { SendMessageInput } from "./messages-service";
import { MessageTransportError } from "./message-transport-error";
import { ConversationAssignmentError } from "./conversation-assignment";
import { prisma } from "./prisma";
import { buildPublicUrl } from "./site-url";
import { quoteDocumentId, quoteFilename } from "./quote-document";
import { fetchQuotePDF, quoteForChat } from "./erp-quote-document";
import { lockWhatsApp, nextStatus, phone, record } from "./ycloud-events";

const formats: Record<string, RegExp> = {
  IMAGE: /\.jpe?g$/i,
  AUDIO: /\.(ogg|mp3|m4a|aac|amr)$/i,
  VIDEO: /\.(mp4|3gp)$/i,
  DOCUMENT: /\.pdf$/i,
};

type UploadedQuote = { id: string; filename: string };
export function whatsAppPayload(input: SendMessageInput, from: string, address: string, quote?: string, pdf?: UploadedQuote) {
  const type = input.type.toLowerCase();
  const recipient = phone(address) ? { to: phone(address) } : { recipient: address };
  const common = {
    from, ...recipient, externalId: "waout:" + input.requestId, type,
    ...(quote ? { context: { message_id: quote } } : {}),
  };
  if (type === "text") {
    if (input.mediaUrl || input.content.length > 4096) throw new MessageTransportError("Revisa el texto. WhatsApp permite hasta 4096 caracteres.", 400);
    return { ...common, text: { body: input.content } };
  }
  const path = input.mediaUrl ?? "";
  if (pdf && type === "document" && quoteDocumentId(path)) {
    return { ...common, document: { ...pdf, caption: input.content } };
  }
  if (!/^\/uploads\/documents\/[\w-]+\.[a-z0-9]+$/i.test(path) || !formats[input.type]?.test(path)) {
    throw new MessageTransportError("Adjunta una imagen, audio, video o PDF compatible con WhatsApp.", 400);
  }
  const caption = input.content.startsWith("Archivo adjunto: ") ? "" : input.content;
  if (caption.length > 1024) throw new MessageTransportError("La descripción admite hasta 1024 caracteres.", 400);
  if (caption && type === "audio") throw new MessageTransportError("Envía el texto y el audio por separado.", 400);
  const filename = path.split("/").pop()!.replace(/^\d+-[a-f0-9]{8}-/, "");
  return { ...common, [type]: {
    link: buildPublicUrl(path), ...(caption ? { caption } : {}),
    ...(type === "document" ? { filename } : {}),
  } };
}

export async function sendWhatsAppMessage(
  conversation: Conversation & { contact: ChatContact },
  input: SendMessageInput,
  agentId: string,
  expectedAssigneeId?: string,
) {
  const apiKey = process.env.YCLOUD_API_KEY?.trim();
  const from = phone(process.env.YCLOUD_WHATSAPP_FROM);
  const address = conversation.contact.externalId;
  if (!apiKey || !from) throw new MessageTransportError("YCloud no está configurado.", 503);
  if (!address || (!phone(address) && !/^[A-Z]{2}\.(?:ENT\.)?[\w-]{1,105}$/.test(address))) {
    throw new MessageTransportError("El chat no tiene un destinatario válido de WhatsApp.");
  }
  const id = "waout:" + input.requestId;
  const conversationId = conversation.id;
  const quoteId = input.type === "DOCUMENT" ? quoteDocumentId(input.mediaUrl) : null;
  let pdf: UploadedQuote | undefined;
  if (quoteId) {
    if (conversation.assignedUserId !== agentId || conversation.botEnabled)
      throw new ConversationAssignmentError("Toma el chat antes de enviar la cotización.", 409);
    const doc = await quoteForChat(prisma, {channel:"WHATSAPP",conversationId}, quoteId);
    if (!doc || input.content !== "Cotización ERP " + doc.quoteNumber)
      throw new MessageTransportError("La cotización no corresponde al chat.",409);
    const filename = quoteFilename(doc.quoteNumber);
    const body = new FormData();
    body.set("file", new File([new Uint8Array(await fetchQuotePDF(doc.erpExternalId))], filename, {type:"application/pdf"}));
    const upload = await fetch("https://api.ycloud.com/v2/whatsapp/media/" + encodeURIComponent(from) + "/upload", {
      method:"POST", headers:{"X-API-Key":apiKey}, body, signal:AbortSignal.timeout(18000), redirect:"error",
    });
    const media = record(await upload.json().catch(()=>null));
    if (!upload.ok || typeof media.id !== "string" || !/^[\w-]{1,180}$/.test(media.id))
      throw new MessageTransportError("WhatsApp no aceptó el PDF. Revisa la conexión y el saldo de YCloud.",409);
    pdf = {id:media.id, filename};
  }
  const reserved = await prisma.$transaction(async tx => {
    await lockWhatsApp(tx, address);
    const current = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    if ((expectedAssigneeId || pdf) && (current.assignedUserId !== (expectedAssigneeId || agentId) || current.botEnabled)) {
      throw new ConversationAssignmentError("Toma esta conversación antes de responder.", 409);
    }
    const previous = await tx.chatMessage.findUnique({ where: { id } });
    if (previous) {
      if (previous.conversationId !== conversationId) throw new MessageTransportError("La solicitud pertenece a otra conversación.");
      return { previous };
    }
    const inbound = await tx.chatMessage.findFirst({
      where: { conversationId, direction: "INBOUND", senderType: "CUSTOMER" },
      select: { createdAt: true }, orderBy: { createdAt: "desc" },
    });
    if (!inbound || Date.now() - inbound.createdAt.getTime() >= 86_400_000) {
      throw new MessageTransportError("La ventana de 24 horas de WhatsApp está cerrada. Espera otro mensaje del cliente.");
    }
    const quote = input.replyToMessageId ? await tx.chatMessage.findFirst({
      where: { id: input.replyToMessageId, conversationId },
    }) : null;
    const wamid = record(quote?.metadata).wamid || quote?.externalMessageId;
    if (input.replyToMessageId && (typeof wamid !== "string" || !wamid.startsWith("wamid."))) {
      throw new MessageTransportError("No se encontró el mensaje de WhatsApp que deseas citar.", 400);
    }
    const payload = whatsAppPayload(input, from, address, typeof wamid === "string" ? wamid : undefined, pdf);
    const agent = await tx.user.findUniqueOrThrow({ where: { id: agentId }, select: { name: true } });
    const changes = await tx.conversation.updateMany({
      where: { id: conversationId, assignedUserId: current.assignedUserId },
      data: {
        lastMessageAt: new Date(), lastReadAt: new Date(), unreadCount: 0, status: "ATENDIENDO", botEnabled: false,
        // An administrator can help without taking the conversation away from an advisor.
        ...(expectedAssigneeId ? { assignedUserId: expectedAssigneeId } : {}),
      },
    });
    if (!changes.count) throw new ConversationAssignmentError("La asignación cambió. Actualiza el chat.", 409);
    await tx.chatMessage.create({ data: {
      id, conversationId, content: input.content, direction: "OUTBOUND", senderType: "AGENT",
      messageType: input.type, mediaUrl: input.mediaUrl, status: "pending",
      metadata: {
        provider: "ycloud", requestId: input.requestId, author: agent.name, agentId,
        ...(pdf ? { filename: pdf.filename } : {}),
        ...(quote ? { replyTo: { id: quote.id, content: quote.content, senderType: quote.senderType } } : {}),
      },
    } });
    return { payload };
  });
  if (reserved.previous) return reserved.previous;

  // A timeout can mean the request was accepted. Only an explicit rejection is retryable.
  let status = "uncertain";
  let httpStatus=0;
  let result: Record<string, unknown> = {};
  try {
    const response = await fetch("https://api.ycloud.com/v2/whatsapp/messages/sendDirectly", {
      method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: JSON.stringify(reserved.payload), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000),
    });
    result = record(await response.json().catch(() => null));
    httpStatus=response.status;
    if (response.ok && (result.id || result.wamid)) {
      status = typeof result.status === "string" && ["sent", "delivered", "read", "failed"].includes(result.status)
        ? result.status : "accepted";
    } else if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      status = "failed";
    }
  } catch {
    // Wait for the signed delivery event. Never log customer content or API credentials.
  }
  return prisma.$transaction(async tx => {
    await lockWhatsApp(tx, address);
    const saved = await tx.chatMessage.findUniqueOrThrow({ where: { id } });
    const metadata = record(saved.metadata);
    const providerId = typeof result.id === "string" ? result.id : metadata.providerId;
    const wamid = typeof result.wamid === "string" ? result.wamid : metadata.wamid;
    const externalId = wamid || providerId;
    return tx.chatMessage.update({
      where: { id },
      data: {
        status: nextStatus(saved.status, status),
        ...(typeof externalId === "string" && externalId.length <= 120 ? { externalMessageId: externalId } : {}),
        metadata: {
          ...metadata, providerId, wamid,
          ...(status === "failed" ? {...deliveryFailure(httpStatus,result),error:"YCloud rechazó el mensaje. Revisa el estado de la línea y el saldo."} : {}),
        } as Prisma.InputJsonObject,
      },
    });
  });
}
