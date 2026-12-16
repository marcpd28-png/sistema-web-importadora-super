import { isBridgeReply } from "./message-author";

export type InboxInvalidation = { ids: string[]; all: boolean };
const eventTypes = new Set(["messageCreated", "messageDeleted", "messageUpdated", "messageContentUpdated", "messageIdAssigned", "messageFailed", "conversationUpdated", "conversationAssigned", "conversationCreated"]);
const id = (value: unknown): value is string => typeof value === "string" && /^\d{1,30}$/.test(value);

/** Discard message bodies, names, attachments and unknown/ephemeral events. */
export function parseInboxInvalidation(raw: string, onBotReply?: (conversationId: string, messageId: string) => void): InboxInvalidation | null {
  if (raw.length > 1024 * 1024) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  const batch = "batch" in value && Array.isArray(value.batch) ? value.batch.slice(0, 64) : [value];
  const ids = new Set<string>();
  let all = false, relevant = false;
  for (const event of batch) {
    if (!event || typeof event !== "object" || typeof event.eventType !== "string" || !eventTypes.has(event.eventType)) continue;
    relevant = true;
    const data = event.data;
    if (!data || typeof data !== "object") { all = true; continue; }
    // ChatbotX echoes the bridge token on creation but can omit it in history.
    if (event.eventType === "messageCreated" && data.messageType === "outgoing" &&
        id(data.id) && id(data.conversationId) && isBridgeReply(data.senderType, data.clientId)) {
      onBotReply?.(data.conversationId, data.id);
    }
    const candidates: unknown[] = [data.conversationId, ...(Array.isArray(data.conversationIds) ? data.conversationIds : [])];
    const valid = candidates.filter(id).slice(0, 200);
    if (!valid.length) all = true;
    for (const candidate of valid) ids.add(candidate);
  }
  return relevant ? { ids: [...ids].slice(0, 200), all } : null;
}

export function mergeInboxInvalidations(a: InboxInvalidation, b: InboxInvalidation): InboxInvalidation {
  const ids = [...new Set([...a.ids, ...b.ids])];
  return { ids: ids.slice(0, 200), all: a.all || b.all || ids.length > 200 };
}

/** Ownership is resolved by the caller immediately before delivery, never cached. */
export function filterInboxInvalidation(event: InboxInvalidation, ownedIds: readonly string[]): InboxInvalidation | null {
  const allowed = new Set(ownedIds);
  const ids = event.ids.filter(value => allowed.has(value));
  return event.all || ids.length ? { ids, all: event.all } : null;
}
