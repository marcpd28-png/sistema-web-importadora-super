const webSessionKey = "importaciones-super:assistant-session";
export const webChatReadyKey = "importaciones-super:chat-ready";
const valid = (id: string | null): id is string => Boolean(id && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id));
const lifetime = 365 * 24 * 60 * 60 * 1000;

type StoragePair = Pick<Window, "sessionStorage" | "localStorage">;

// Reading from another tab must not write back or keep waking up its peers.
export function savedWebSession(storage: StoragePair = window) {
  try {
    const saved = JSON.parse(storage.localStorage.getItem(webSessionKey) ?? "null");
    if (valid(saved?.id) && Number.isFinite(saved.expires)) {
      return saved.expires <= Date.now() ? null : saved.id as string;
    }
  } catch { /* storage disabled or damaged */ }
  try {
    const id = storage.sessionStorage.getItem(webSessionKey);
    if (valid(id)) return id;
  } catch { /* private mode */ }
  return null;
}

// Only remember an opaque id. A private link may be opened on someone else's
// device and must never replace the browser's own conversation.
export function webSession(newId: () => string, link: string | null, reset = false, storage: StoragePair = window) {
  if (!reset && valid(link)) return link;
  const id = (!reset && savedWebSession(storage)) || newId();
  try { storage.sessionStorage.setItem(webSessionKey, id); } catch { /* usable in memory */ }
  try {
    storage.localStorage.setItem(webSessionKey, JSON.stringify({ id, expires: Date.now() + lifetime }));
    // Do not wake every other tab when a page merely renews its expiration.
    if (reset) storage.localStorage.setItem(webChatReadyKey, String(Date.now()));
  } catch { /* session only */ }
  return id;
}
