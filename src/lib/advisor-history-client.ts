import { readInboxResponse } from "./inbox-response";
import type { SocialMessage } from "./social-inbox";

export type AdvisorPage = { data: SocialMessage[]; nextCursor: string | null; botEnabled: boolean; version?: string };
type Received = AdvisorPage & { order?: string[] };

export function restoreAdvisorPage(incoming: Received, prior?: AdvisorPage): AdvisorPage {
  const { order, ...page } = incoming;
  if (!order) return page;
  const byId = new Map(prior?.data.map(m => [m.id, m]));
  for (const item of page.data) byId.set(item.id, item);
  return { ...page, data: order.map(id => {
    const row = byId.get(id);
    if (!row) throw Error("Actualiza la conversación para recuperar los mensajes.");
    return row;
  }) };
}

type Mode = "idle" | "intent" | "open" | "refresh";
type Entry = {
  page?: AdvisorPage; at: number; dirty: boolean;
  pending?: Promise<AdvisorPage>; expiry?: ReturnType<typeof setTimeout>;
  intent?: string; started?: number;
};

export function likelyChats(rows: { id: string; needsReply?: boolean | null }[], current?: string) {
  const index = rows.findIndex(c => c.id === current);
  const nearby = rows[index + 1];
  const ids = [nearby, ...rows.slice(0, 5).filter(c => c.needsReply), ...rows.slice(0, 3)]
    .filter(row => row && row.id !== current).map(row => row.id);
  return [...new Set(ids)].slice(0, 2);
}

// Per mounted advisor tab. The bytes never enter localStorage or sessionStorage.
// An idle download alone cannot authorize a selection: validate the assignment
// again at pointer/keyboard intent, or on click if there was no recent intent.
export function createAdvisorHistory(base: string, scope: string) {
  const entries = new Map<string, Entry>();
  const outstanding = new Set<Promise<AdvisorPage>>();
  const now = () => Date.now();
  function remove(id: string) {
    clearTimeout(entries.get(id)?.expiry);
    entries.delete(id);
  }
  const recent = (e: Entry) => e.page && !e.dirty && now() - e.at < 20000;

  async function request(id: string, mode: Mode, old?: AdvisorPage, validate = false) {
    const speculative = mode === "idle" || mode === "intent";
    const headers: Record<string, string> = { "X-Inbox-Scope": scope };
    if (old?.version) headers["X-Inbox-Known"] = old.version;
    if (validate) headers["X-Inbox-Validate"] = "1";
    const response = await fetch(base + "?conversationId=" + encodeURIComponent(id) + (mode === "refresh" ? "&fresh=1" : ""), {
      cache: "no-store", priority: mode === "idle" ? "low" : "auto", headers,
      signal: AbortSignal.timeout(speculative ? 5500 : 25000),
    });
    if (response.status === 204 && old) return old;
    const body = await readInboxResponse(response);
    if (!response.ok) throw Object.assign(new Error(body.error || "No se pudo actualizar la bandeja."), { status: response.status });
    return restoreAdvisorPage(body, old);
  }

  function read(id: string, mode: Mode, intent?: string): Promise<AdvisorPage> {
    const prior = entries.get(id);
    if (prior && mode !== "refresh") {
      // A long hover is not a current authorization. Recheck on selection.
      if (mode === "open" && intent && prior.intent === intent && !prior.dirty && now() - (prior.started ?? 0) < 350) {
        prior.intent = undefined;
        if (prior.pending) return prior.pending;
        if (prior.page) return Promise.resolve(prior.page);
      }
      if (prior.pending) return prior.pending;
    }
    const old = prior?.page;
    const validate = !!(prior && recent(prior) && (mode === "intent" || mode === "open"));
    const entry: Entry = { page: old, at: prior?.at ?? 0, dirty: false, intent, started: now() };
    remove(id);
    if (entries.size >= 15) remove(entries.keys().next().value!);
    entries.set(id, entry);
    entry.expiry = setTimeout(() => entries.delete(id), 120000);
    entry.expiry.unref?.();
    const promise = request(id, mode, old, validate).then(page => {
      if (entries.get(id) === entry) {
        entry.page = page;
        if (old !== page || !validate) entry.at = now();
      }
      return page;
    }).catch(error => {
      if (entries.get(id) === entry) remove(id);
      if (error?.status === 403) window.dispatchEvent(new Event("super:inbox-logout"));
      throw error;
    }).finally(() => {
      entry.pending = undefined;
      outstanding.delete(promise);
    });
    entry.pending = promise;
    outstanding.add(promise);
    return promise;
  }

  return {
    read,
    warm(id: string) {
      const e = entries.get(id);
      return !!(e && recent(e));
    },
    idle(id: string) {
      const entry = entries.get(id);
      if (outstanding.size || (entry && (entry.pending || recent(entry)))) return;
      return read(id, "idle").catch(() => undefined);
    },
    invalidate(ids?: string[]) {
      for (const id of ids ?? entries.keys()) {
        const entry = entries.get(id);
        if (entry) entries.set(id, { page: entry.page, at: entry.at, expiry: entry.expiry, dirty: true });
      }
    },
    remove,
    clear() { for (const id of entries.keys()) remove(id); },
  };
}
