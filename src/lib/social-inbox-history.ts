import { socialAttachmentIndex, socialAttachmentScope } from "./social-attachment-index";
import { createInboxSingleFlight } from "./inbox-single-flight";
import { withSocialAuthors } from "./social-message-authors";
import {
  dedupeSocialMessages, providerBotName, safeSocialMessage, socialConversation, socialInboxApiUrl,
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
    socialAttachmentIndex.remember(socialAttachmentScope(channel), id, inbox.id, page.data, mediaObservedAt, cursor);
    // Keep original attachment fingerprints until echoes are merged. Never
    // accept a display name supplied by the provider as a staff signature.
    const channelMessages = page.data.filter(message => message.contactInboxId === inbox.id)
      .map(message => ({ ...message, authorName: providerBotName(message) }));
    const attributed = await withSocialAuthors(channel, id, channelMessages);
    const readThrough = Date.parse(inbox.contactLastReadAt || "");
    return {
      ...page,
      data: dedupeSocialMessages(attributed).map(message => {
        const safe = safeSocialMessage(message, { channel, conversationId: id });
        if (!safe.systemEvent && message.authorName) safe.authorName = message.authorName;
        if (safe.messageType === "outgoing" && safe.sourceId && !safe.deletedAt && !safe.sendError && !safe.systemEvent) {
          safe.receipt = Date.parse(safe.createdAt) <= readThrough ? "read" : safe.receipt ?? "sent";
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
  async function lookupPage(cursor: string) {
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
    socialAttachmentIndex.remember(scope, id, inbox.id, page.data, observedAt, cursor);
    const message = page.data.find(row => row.id === messageId);
    if (!message) return { nextCursor: page.nextCursor };
    if (message.deletedAt || message.contactInboxId !== inbox.id) return { file: null };
    const indexed = socialAttachmentIndex.find(scope, id, messageId, attachmentId);
    // A newer observation may already have revoked the attachment.
    return { file: indexed === undefined
      ? message.attachments?.find(item => item.id === attachmentId) ?? null : indexed };
  }

  const hint = socialAttachmentIndex.pageCursor(scope, id, messageId);
  let hintedPage: Awaited<ReturnType<typeof lookupPage>> | undefined;
  if (hint) {
    try {
      hintedPage = await lookupPage(hint);
      if (hintedPage.file !== undefined) return hintedPage.file;
    } catch (error) {
      // An expired provider cursor can be recovered by following current pagination.
      if (!(error instanceof SocialInboxError) || ![400, 404, 410, 422].includes(error.upstreamStatus ?? 0)) throw error;
    }
  }

  let cursor = "";
  const visited = new Set<string>();
  while (visited.size < 100 && !visited.has(cursor)) {
    visited.add(cursor);
    const result = cursor === hint && hintedPage ? hintedPage : await lookupPage(cursor);
    if (result.file !== undefined) return result.file;
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return null;
}
