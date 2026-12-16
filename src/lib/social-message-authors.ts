import { prisma } from "./prisma";
import { staffName } from "./message-author";
import type { SocialChannel, SocialMessage } from "./social-inbox";

function scope(channel: SocialChannel, conversationId: string) {
  return { workspaceId: process.env.SOCIAL_INBOX_WORKSPACE_ID || "", channel, conversationId };
}

// The provider has already accepted this message. A bookkeeping failure must
// not make the composer offer to send it a second time.
export async function saveSocialAuthor(channel: SocialChannel, conversationId: string, messageId: string, name: string) {
  const key = { ...scope(channel, conversationId), messageId };
  const authorName = staffName(name);
  try {
    // An idempotent replay must return the original sender, even after a transfer.
    const inserted = await prisma.socialMessageAuthor.createMany({ data: [{ ...key, authorName }], skipDuplicates: true });
    if (inserted.count) return authorName;
    const saved = await prisma.socialMessageAuthor.findUniqueOrThrow({
      where: { workspaceId_channel_conversationId_messageId: key }, select: { authorName: true },
    });
    return saved.authorName;
  } catch {
    console.warn("[messages] No se pudo guardar el autor de la respuesta.");
    return authorName;
  }
}

export async function withSocialAuthors(channel: SocialChannel, conversationId: string, messages: SocialMessage[]) {
  const ids = messages.filter(m => m.messageType === "outgoing" && !m.systemEvent && !m.authorName).map(m => m.id);
  if (!ids.length) return messages;
  try {
    const authors = await prisma.socialMessageAuthor.findMany({
      where: { ...scope(channel, conversationId), messageId: { in: ids } },
      select: { messageId: true, authorName: true },
    });
    const names = new Map(authors.map(row => [row.messageId, row.authorName]));
    return messages.map(message => {
      const authorName = names.get(message.id);
      return authorName && message.messageType === "outgoing" && !message.systemEvent ? { ...message, authorName } : message;
    });
  } catch {
    console.warn("[messages] No se pudieron consultar los autores.");
    return messages;
  }
}
