import { dedupeSocialMessages, type SocialMessage } from "./social-inbox";

// API responses are plain JSON. Compare the incoming page only and retain
// unchanged objects so an idle refresh doesn't repaint or scroll the chat.
export function mergeSocialHistory(previous: SocialMessage[], incoming: SocialMessage[]) {
  const known = new Map(previous.map(message => [message.id, message]));
  const changes = incoming.filter(message => {
    if (message.systemEvent) return false;
    const existing = known.get(message.id);
    return !existing || JSON.stringify(existing) !== JSON.stringify(message);
  });
  if (!changes.length) return previous;
  // A webhook echo and its acknowledgement can have different row ids.
  return dedupeSocialMessages([...previous, ...changes])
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
