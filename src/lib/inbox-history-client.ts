import { dedupeSocialMessages, type messengerActivity, type SocialMessage } from "./social-inbox";

type Activity = ReturnType<typeof messengerActivity>;

// Keep the new assignment from the list even if its preview predates a
// message already shown in the open chat.
export function mergeMessengerPreview<T extends Partial<Activity>>(previous: T, next: T): T {
  if (previous.needsReply == null) return next;
  const elapsed = (next.activityAt ?? 0) - (previous.activityAt ?? 0);
  const simultaneousReply = elapsed === 0 && previous.needsReply && next.needsReply === false;
  if (next.needsReply != null && elapsed >= 0 && !simultaneousReply) return next;
  return { ...next, preview: previous.preview, needsReply: previous.needsReply, activityAt: previous.activityAt, pendingSince: previous.pendingSince };
}

export function isMessengerOverdue(chat: Partial<Activity>, now: number) {
  const since = chat.pendingSince ?? chat.activityAt;
  return chat.needsReply === true && since != null && now - since > 24 * 60 * 60 * 1000;
}

export function formatMessengerWait(since: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - since) / 60000));
  if (minutes < 1) return "< 1 min";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return [days && `${days} d`, hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
}

// API responses are plain JSON. Compare the incoming page only and retain
// unchanged objects so an idle refresh doesn't repaint or scroll the chat.
export function mergeSocialHistory(previous: SocialMessage[], incoming: SocialMessage[]) {
  const known = new Map(previous.map(message => [message.id, message]));
  let changed = false;
  for (const message of incoming) {
    if (message.systemEvent) continue;
    const existing = known.get(message.id);
    // A late acknowledgement or older page must not undo a delivery receipt.
    if (existing?.receipt && !message.receipt && !message.deletedAt && !message.sendError) continue;
    const next = existing?.receipt === "read" && message.receipt === "sent"
      ? { ...message, receipt: existing.receipt }
      : message;
    if (existing && JSON.stringify(existing) === JSON.stringify(next)) continue;
    // Messenger can populate or replace sourceId after the send. Update the
    // stable row first, before grouping distinct rows by their provider id.
    known.set(message.id, next);
    changed = true;
  }
  if (!changed) return previous;
  // A webhook echo and its acknowledgement can have different row ids.
  return dedupeSocialMessages([...known.values()])
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function precedingQuestions<T>(messages: T[], question: (message: T) => string | null | undefined) {
  let last = "";
  return messages.map(message => {
    const previous = last;
    last = question(message) || last;
    return previous;
  });
}
