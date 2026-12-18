import { dedupeSocialMessages, type SocialMessage } from "./social-inbox";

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
