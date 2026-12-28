import type { ChatMessage } from "@/types/messages";
import { catalogPhotoCode } from "./telegram-product-image";

export type MessageReply = {
  id: string;
  content: string;
  senderType: string;
};

export function createMessageReply(message: ChatMessage): MessageReply {
  const labels: Record<string, string> = { IMAGE: "Imagen", VIDEO: "Video", AUDIO: "Audio", DOCUMENT: "Documento" };
  return { id: message.id, content: message.content || labels[message.messageType] || "Mensaje", senderType: message.senderType };
}

// The customer and the inbox see the same short label, even for a photo with no caption.
export function storeMessageReply(message: Pick<ChatMessage, "id" | "content" | "messageType" | "mediaUrl" | "senderType">): MessageReply {
  const { id, senderType } = message;
  if (message.messageType === "IMAGE") {
    const code = catalogPhotoCode(message.mediaUrl);
    return { id, senderType, content: code ? "Imagen · " + code : "Imagen" };
  }
  const short = message.content.replace(/\s+/g, " ").trim().slice(0, 160);
  const sensitive = /(?:\d[ -]?){7}|@|comprobante|contrase[ñn]a/i.test(short);
  return { id, senderType, content: short && !sensitive ? short : "Mensaje de la tienda" };
}

export function readMessageReply(metadata: unknown): MessageReply | null {
  if (!metadata || typeof metadata !== "object" || !("replyTo" in metadata)) return null;
  const reply = metadata.replyTo;
  if (!reply || typeof reply !== "object" || !("id" in reply) || !("content" in reply) || !("senderType" in reply)) return null;
  return typeof reply.id === "string" && typeof reply.content === "string" && typeof reply.senderType === "string"
    ? { id: reply.id, content: reply.content, senderType: reply.senderType } : null;
}
