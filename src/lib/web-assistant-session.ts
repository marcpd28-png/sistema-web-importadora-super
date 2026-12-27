const key = "importaciones-super:assistant-session";
const valid = (id: string | null): id is string => Boolean(id && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id));
const lifetime = 365 * 24 * 60 * 60 * 1000;

type StoragePair = Pick<Window, "sessionStorage" | "localStorage">;

// Only remember an opaque id. A private link may be opened on someone else's
// device and must never replace the browser's own conversation.
export function webSession(newId: () => string, link: string | null, reset = false, storage: StoragePair = window) {
  if (!reset && valid(link)) return link;
  let id: string | null = null;
  if (!reset) {
    // A stale tab must not undo "Nueva consulta" in a different tab.
    let expired = false;
    try {
      const saved = JSON.parse(storage.localStorage.getItem(key) ?? "null");
      if (valid(saved?.id) && Number.isFinite(saved.expires)) {
        expired = saved.expires <= Date.now();
        if (!expired) id = saved.id;
      }
    } catch { /* storage disabled or damaged */ }
    if (!id && !expired) {
      try { id = storage.sessionStorage.getItem(key); } catch { /* private mode */ }
    }
  }
  if (!valid(id)) id = newId();
  try { storage.sessionStorage.setItem(key, id); } catch { /* usable in memory */ }
  try { storage.localStorage.setItem(key, JSON.stringify({ id, expires: Date.now() + lifetime })); } catch { /* session only */ }
  return id;
}
