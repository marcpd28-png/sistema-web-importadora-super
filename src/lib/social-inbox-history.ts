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
