import {
  dedupeSocialMessages, safeSocialMessage, socialAttachmentKind, socialConversation, SocialInboxError,
  socialRequest, type SocialChannel, type SocialMessage, type SocialPage,
} from "../social-inbox";
import { fingerprintSuperBotEvent as digest } from "../super-bot-security";

export type Turn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  image: boolean;
  imageUrl?: string | null;
};

export function incidentId(channel: SocialChannel, conversationId: string, messageId: string) {
  return digest([channel, conversationId, messageId]);
}

// Read the exact channel inbox once, then follow the provider's cursors. A
// timeout, corrupt page or cursor loop must never produce a partial analysis.
export async function readConversation(channel: SocialChannel, conversationId: string, timeout = 30_000, targetId?: string) {
  const signal = AbortSignal.timeout(timeout);
  const { conversation, inbox } = await socialConversation(conversationId, channel, signal);
  if (conversation.id !== conversationId) throw new SocialInboxError("El chat cambió.", 409);
  const seen = new Set<string>();
  const entries: SocialMessage[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ perPage: "50" });
    if (cursor) {
      if (seen.has(cursor) || cursor.length > 2000) throw new SocialInboxError("Historial incompleto. Vuelve a intentarlo.");
      seen.add(cursor);
      query.set("cursor", cursor);
    }
    signal.throwIfAborted();
    const page: SocialPage<SocialMessage> = await socialRequest(
      `/conversations/${conversationId}/messages?${query}`, undefined, undefined, signal,
    );
    if (!Array.isArray(page.data) || (page.nextCursor != null && typeof page.nextCursor !== "string")) {
      throw new SocialInboxError("No se pudo comprobar el historial completo.");
    }
    for (const m of page.data) if (m.contactInboxId === inbox.id) entries.push(m);
    cursor = page.nextCursor;
  } while (cursor);

  const messages: Turn[] = [];
  let originalUrl: string | null = null;
  const ordered = dedupeSocialMessages(entries).sort((a, b) =>
    Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id, "en", { numeric: true }));
  for (const row of ordered) {
    const m = safeSocialMessage(row, { channel, conversationId });
    if (m.deletedAt || m.sendError || m.systemEvent) continue;
    const incoming = m.messageType === "incoming" && (!m.senderType || m.senderType === "contact");
    if (!incoming && m.messageType !== "outgoing") continue;
    const image = m.attachments?.find(file => socialAttachmentKind(file) === "image");
    const id = incidentId(channel, conversationId, m.sourceId || m.id);
    // Keep storage URLs out of the turn list returned to the review panel.
    if (id === targetId && incoming && image && row.attachments?.length === 1) {
      originalUrl = row.attachments[0].url;
    }
    messages.push({
      id,
      role: incoming ? "user" : "assistant",
      text: m.text?.trim() ?? "", at: m.createdAt, image: Boolean(image), imageUrl: image?.url,
    });
  }
  return { messages, botEnabled: conversation.botEnabled, originalUrl };
}

export function failureType(text: string) {
  if (/no pude identificar el producto con seguridad/i.test(text)) return "unmatched";
  if (/no pude analizar la imagen ahora/i.test(text)) return "unavailable";
  if (/no pude leer la imagen para confirmar el precio/i.test(text)) return "unreadable";
  if (/recibí tu archivo o imagen\. puedo ayudarte a ubicarlo/i.test(text)) return "attachment";
  return null;
}

export function historicalFailures(messages: Turn[]) {
  const failures = [];
  let photo: Turn | undefined;
  for (const turn of messages) {
    if (turn.role === "user") {
      if (turn.image) photo = turn;
    } else if (photo) {
      const original = failureType(turn.text);
      if (original) failures.push({ id: photo.id, original, createdAt: new Date(photo.at) });
      // A first-contact welcome can be delivered just before the fallback.
      if (original || !/bienvenido/i.test(turn.text)) photo = undefined;
    }
  }
  return failures;
}
