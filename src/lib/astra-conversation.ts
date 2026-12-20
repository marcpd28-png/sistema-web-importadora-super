import { createHash } from "node:crypto";
import { cleanText } from "./astra-clean-text";
import type { Turn } from "./whatsapp-draft";
import type { ShoppingMemory } from "./astra-policy";

export const validCustomer = (m: Turn) => m.senderType === "CUSTOMER" && m.direction === "INBOUND" &&
  !["deleted", "failed"].includes(m.status ?? "") && !!(m.content.trim() || m.media);
export const turnDigest = (m: Turn) => createHash("sha256").update(JSON.stringify([
  m.messageType, m.content, m.media?.kind, m.media?.id, ...(m.media?.images??[]),
])).digest("hex");

// Work on the actual consecutive messages. recentTurns may remove an adviser
// reply to make room for preferences, so it cannot establish this boundary.
export function unanswered(previous: Turn[], limit: number, latest: Turn) {
  const pending: Turn[] = [];
  for (const t of previous.slice(0, limit)) {
    if (t.status === "failed" || t.status === "deleted") continue;
    if (!validCustomer(t) || t.messageType !== "TEXT" || t.media ||
        latest.createdAt.getTime() - t.createdAt.getTime() >= 86_400_000 ||
        t.content.startsWith("El cliente compartió ")) break;
    pending.unshift(t);
  }
  return pending;
}

export function batchDigest(turns: Turn[]) {
  return createHash("sha256").update("multi-v5:").update(JSON.stringify(turns.map(t =>
    [t.id, turnDigest(t), t.productContextCode, t.contextCategorySlug]))).digest("hex");
}

function photo(m: Turn) {
  return m.direction === "OUTBOUND" && (m.outgoingPhoto || m.messageType === "IMAGE" ||
    /^El cliente compartió /.test(m.content) || / · Vista \d+$/.test(m.content.trim()));
}

// Keep the immediate turns intact for attachment proximity checks. This
// compact view is only used for sales context, in chronological order.
export function recentTurns(previous: Turn[], limit: number, preferRecent = false) {
  if (!limit) return [];
  // Messenger sends the offer as the first photo caption. Keep that offer,
  // while ignoring the separate image-only messages in both channels.
  const turns = previous.filter(m => m.messageType === "TEXT" && !m.id.startsWith("astra-payment-") &&
    (!photo(m) || (m.astraReply && /\bs\s*\/\s*\d/i.test(m.content))) &&
    (validCustomer(m) || (m.direction === "OUTBOUND" && ["AGENT", "BOT"].includes(m.senderType) &&
      !["deleted", "failed"].includes(m.status ?? "") && !!m.content.trim())));
  // On manual regeneration keep the adviser's latest questions alongside the
  // customer's answers, even if older customer messages fill the window.
  const selected = new Set((preferRecent ? turns : turns.filter(validCustomer)).slice(0, limit));
  // Preserve a short numbered comparison for "el segundo", without letting
  // a long series of captions crowd out customer preferences.
  const leading = turns.slice(0, limit);
  if (leading.some(validCustomer) && leading[0]?.direction === "OUTBOUND" &&
      /\n¿Cuál [^\n]+$/.test(leading[0].content)) {
    selected.clear();
    leading.forEach(m => selected.add(m));
  }
  for (const m of turns) {
    if (selected.size >= limit) break;
    selected.add(m);
  }
  return turns.filter(t => selected.has(t)).reverse().map(t => ({
    role: t.senderType === "CUSTOMER" ? "user" as const : "assistant" as const,
    text: cleanText(t.content),
    ...(t.shopping && validCustomer(t) ? { shopping: t.shopping } : {}),
  }));
}

export function mergeCustomers(raw: Turn[], older: Turn[]) {
  const existing = new Set(raw.map(m => m.id));
  return [...raw, ...older.filter(m => !existing.has(m.id) && validCustomer(m))];
}

export type SavedSearch = { messageId: string; digest: string; shopping: ShoppingMemory | null };
export function restoreSearch(turns: Turn[], saved: SavedSearch[]) {
  for (const m of turns.slice(1)) {
    if (!validCustomer(m)) continue;
    const prior = saved.find(row => row.messageId === m.id);
    if (prior?.shopping && prior.digest === turnDigest(m)) m.shopping = prior.shopping;
  }
  return turns;
}
