import { socialAttachmentIndex, socialAttachmentScope } from "./social-attachment-index";
import { createInboxSingleFlight } from "./inbox-single-flight";
import {
  dedupeSocialMessages, safeSocialMessage, socialConversation, socialInboxApiUrl,
  socialRequest, SocialInboxError, type SocialChannel, type SocialMessage, type SocialPage,
} from "./social-inbox";

const reads = createInboxSingleFlight();

/** Caller must authenticate and check adviser assignment before calling this. */
export function socialConversationHistory(channel: SocialChannel, id: string, cursor?: string | null, fresh = false) {
  if (!/^\d+$/.test(id)) throw new SocialInboxError("Conversación no válida.", 400);
  if (cursor && cursor.length > 2000) throw new SocialInboxError("Cursor no válido.", 400);
  const query = new URLSearchParams({ perPage: "50" });
  if (cursor) query.set("cursor", cursor);
  // Include the provider/credential scope if the deployment configuration changes.
  const key = JSON.stringify([socialInboxApiUrl(), process.env.SOCIAL_INBOX_INTERNAL_API_URL, process.env.SOCIAL_INBOX_API_TOKEN, channel, id, cursor || ""]);
  return reads.run(key, async () => {
    // These reads are independent. Validate the channel before returning any data.
    const mediaObservedAt = Date.now();
    const [{ conversation, inbox }, page] = await Promise.all([
      socialConversation(id, channel),
      socialRequest<SocialPage<SocialMessage>>(`/conversations/${id}/messages?${query}`),
    ]);
    socialAttachmentIndex.remember(socialAttachmentScope(channel), id, inbox.id, page.data, mediaObservedAt);
    const channelMessages = page.data.filter(message => message.contactInboxId === inbox.id);
    const readThrough = Date.parse(inbox.contactLastReadAt || "");
    return {
      ...page,
      data: dedupeSocialMessages(channelMessages).map(message => {
        const safe = safeSocialMessage(message, { channel, conversationId: id });
        if (safe.messageType === "outgoing" && safe.sourceId && !safe.deletedAt && !safe.sendError && !safe.systemEvent) {
          safe.receipt = Date.parse(safe.createdAt) <= readThrough ? "read" : "sent";
        }
        return safe;
      }),
      botEnabled: conversation.botEnabled,
    };
  }, fresh);
}

/** A delayed thumbnail can miss the metadata saved when the chat was opened. */
export async function findSocialAttachment(channel: SocialChannel, id: string, messageId: string, attachmentId: string) {
  const scope = socialAttachmentScope(channel);
  const cached = socialAttachmentIndex.find(scope, id, messageId, attachmentId);
  if (cached !== undefined) return cached;

  // Share concurrent lookups for the same chat. The route checks session and
  // assignment on every request, including hits in the metadata index.
  const key = JSON.stringify([scope, process.env.SOCIAL_INBOX_INTERNAL_API_URL, id]);
  const conversation = reads.run(key, () => socialConversation(id, channel));
  const visited = new Set<string>();
  let cursor = "";
  while (visited.size < 100 && !visited.has(cursor)) {
    visited.add(cursor);
    const query = new URLSearchParams({ perPage: "50" });
    if (cursor) query.set("cursor", cursor);
    const [{ inbox }, { page, observedAt }] = await Promise.all([
      conversation,
      reads.run(`${key}:${cursor}`, async () => {
        const observedAt = Date.now();
        const page = await socialRequest<SocialPage<SocialMessage>>(`/conversations/${id}/messages?${query}`);
        return { page, observedAt };
      }),
    ]);
    socialAttachmentIndex.remember(scope, id, inbox.id, page.data, observedAt);
    const message = page.data.find(row => row.id === messageId);
    if (message) {
      if (message.deletedAt || message.contactInboxId !== inbox.id) return null;
      const file = socialAttachmentIndex.find(scope, id, messageId, attachmentId);
      // A very slow upstream read can outlive the index TTL.
      return file === undefined ? message.attachments?.find(item => item.id === attachmentId) ?? null : file;
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return null;
}
