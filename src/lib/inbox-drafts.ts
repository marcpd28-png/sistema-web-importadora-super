const PREFIX = "super:inbox-drafts:v1:";
const TTL_MS = 8 * 60 * 60 * 1000;
const MAX_DRAFTS = 40;
export type InboxDraft = { text: string; attachment: File | null };
type Entry = InboxDraft & { updatedAt: number };
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export function clearInboxDrafts(storage?: DraftStorage) {
  try {
    const target = storage ?? window.sessionStorage;
    for (let i = target.length - 1; i >= 0; i--) {
      const key = target.key(i);
      if (key?.startsWith(PREFIX)) target.removeItem(key);
    }
  } catch { /* Private browsing/storage restrictions must not block logout. */ }
}

/** Text survives reload in this tab; selected files stay only in memory. */
export function createInboxDraftStore(scope: string, storage?: DraftStorage, now = Date.now, maxTextLength = 1000) {
  const entries = new Map<string, Entry>();
  const key = PREFIX + scope;
  try {
    const saved: unknown = JSON.parse(storage?.getItem(key) || "[]");
    if (Array.isArray(saved)) for (const row of saved.slice(-MAX_DRAFTS)) {
      if (Array.isArray(row) && row.length === 2 && typeof row[0] === "string" && row[0].length <= 150) {
        const item = row[1];
        if (item && typeof item.text === "string" && item.text.length <= maxTextLength && typeof item.updatedAt === "number" && item.updatedAt <= now() && now() - item.updatedAt < TTL_MS) {
          entries.set(row[0], { text: item.text, attachment: null, updatedAt: item.updatedAt });
        }
      }
    }
  } catch { /* Corrupt/quota-limited storage falls back to memory. */ }
  const save = () => {
    try {
      if (!entries.size) storage?.removeItem(key);
      else storage?.setItem(key, JSON.stringify([...entries].map(([id, value]) => [id, { text: value.text, updatedAt: value.updatedAt }])));
    } catch { /* Drafts remain available in memory. */ }
  };
  return {
    get(id: string): InboxDraft {
      const entry = entries.get(id);
      if (entry && now() - entry.updatedAt >= TTL_MS) { entries.delete(id); save(); return { text: "", attachment: null }; }
      return entry ?? { text: "", attachment: null };
    },
    set(id: string, value: InboxDraft) {
      entries.delete(id);
      if (value.text || value.attachment) entries.set(id, { ...value, text: value.text.slice(0, maxTextLength), updatedAt: now() });
      while (entries.size > MAX_DRAFTS) entries.delete(entries.keys().next().value!);
      save();
    },
    clear() { entries.clear(); save(); },
  };
}
