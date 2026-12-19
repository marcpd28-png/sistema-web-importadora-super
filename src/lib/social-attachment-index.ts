import { createHash } from "node:crypto";

type Attachment = { id: string; name: string | null; url: string | null; fileType?: string; mimeType?: string; originPath?: string | null; thumbnailPath?: string | null };
type Message = { id: string; contactInboxId: string; deletedAt: string | null; attachments?: Attachment[] };
type Entry = { observedAt: number; expiresAt: number; files: Attachment[] };

// Metadata only, shared by Next route bundles in the same process. Every media
// request still authenticates the user and checks current queue ownership.
export function createAttachmentIndex(now = Date.now, ttl = 15_000, limit = 1000) {
  const entries = new Map<string, Entry>();
  // A location hint contains no file metadata. Older thumbnails still require a live read.
  const locations = new Map<string, { cursor: string; expiresAt: number }>();
  const key = (scope: string, conversationId: string, messageId: string) => JSON.stringify([scope, conversationId, messageId]);
  return {
    remember(scope: string, conversationId: string, inboxId: string, messages: Message[], observedAt = now(), cursor?: string | null) {
      for (const message of messages) {
        const id = key(scope, conversationId, message.id);
        if ((entries.get(id)?.observedAt ?? -Infinity) > observedAt) continue;
        const files = message.deletedAt || message.contactInboxId !== inboxId ? [] : (message.attachments || []).map(file => ({ ...file }));
        locations.delete(id);
        if (files.length && cursor && cursor.length <= 2000) {
          locations.set(id, { cursor, expiresAt: observedAt + 10 * 60_000 });
        }
        entries.delete(id);
        entries.set(id, { observedAt, expiresAt: observedAt + ttl, files });
      }
      for (const [id, entry] of entries) if (entry.expiresAt <= now()) entries.delete(id);
      while (locations.size > limit) locations.delete(locations.keys().next().value!);
      while (entries.size > limit) entries.delete(entries.keys().next().value!);
    },
    pageCursor(scope: string, conversationId: string, messageId: string) {
      const id = key(scope, conversationId, messageId);
      const location = locations.get(id);
      if (location && location.expiresAt > now()) return location.cursor;
      locations.delete(id);
      return undefined;
    },
    find(scope: string, conversationId: string, messageId: string, attachmentId: string) {
      const id = key(scope, conversationId, messageId);
      const entry = entries.get(id);
      if (!entry || entry.expiresAt <= now()) { entries.delete(id); return undefined; }
      // null means an authoritative absence/deletion, undefined a cache miss.
      const file = entry.files.find(file => file.id === attachmentId);
      return file ? { ...file } : null;
    },
  };
}

const processCache = globalThis as typeof globalThis & { socialAttachmentIndex?: ReturnType<typeof createAttachmentIndex> };
export const socialAttachmentIndex = processCache.socialAttachmentIndex ??= createAttachmentIndex();

export function socialAttachmentScope(channel: string) {
  return createHash("sha256").update(JSON.stringify([
    channel, process.env.SOCIAL_INBOX_INTERNAL_API_URL || "", process.env.SOCIAL_INBOX_API_URL || "", process.env.SOCIAL_INBOX_API_TOKEN || "",
    process.env.SOCIAL_INBOX_WORKSPACE_ID || "",
  ])).digest("hex");
}
