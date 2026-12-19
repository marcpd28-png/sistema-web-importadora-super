import { mergeInboxInvalidations, type InboxInvalidation } from "./inbox-realtime-events";

/** Coalesce bursts, but retain an event received during an unfinished refresh. */
export function createInboxEventPump(run: (event: InboxInvalidation) => Promise<void>, delayMs = 200, minIntervalMs = 0) {
  let pending: InboxInvalidation | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false, stopped = false;
  let lastStart = -Infinity;
  const schedule = () => {
    const wait = Math.max(delayMs, minIntervalMs - (Date.now() - lastStart));
    timer = setTimeout(() => void flush(), wait);
  };
  const flush = async () => {
    timer = undefined;
    if (busy || stopped || !pending) return;
    lastStart = Date.now();
    const event = pending; pending = null; busy = true;
    try { await run(event); } catch { /* Normal polling remains the recovery path. */ }
    finally {
      busy = false;
      if (pending && !stopped) schedule();
    }
  };
  return {
    push(event: InboxInvalidation) {
      if (stopped) return;
      pending = pending ? mergeInboxInvalidations(pending, event) : event;
      if (!timer && !busy) schedule();
    },
    stop() { stopped = true; pending = null; clearTimeout(timer); },
  };
}

export function connectInboxEvents(url: string, onEvent: (event: InboxInvalidation) => void, onStatus: (ready: boolean) => void, onAssignment?: (removed: string[]) => void) {
  let stream: EventSource | undefined, retry: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  let stopped = false, failures = 0, lastSignal = Date.now();
  const disconnect = () => { stream?.close(); stream = undefined; clearTimeout(retry); clearInterval(watchdog); onStatus(false); };
  const schedule = () => {
    disconnect();
    if (!stopped && !document.hidden) retry = setTimeout(open, Math.min(30000, 1000 * 2 ** Math.min(failures++, 5)) + Math.random() * 500);
  };
  const open = () => {
    if (stopped || document.hidden || stream) return;
    const current = new EventSource(url); stream = current; lastSignal = Date.now();
    current.onmessage = message => {
      if (stream !== current) return;
      try {
        const value = JSON.parse(message.data);
        lastSignal = Date.now();
        if (value.type === "status") { onStatus(value.ready === true); if (value.ready === true) { failures = 0; onEvent({ ids: [], all: true }); } }
        else if (value.type === "invalidate" && Array.isArray(value.ids) && value.ids.length <= 200 && value.ids.every((id: unknown) => typeof id === "string" && /^\d{1,30}$/.test(id))) onEvent({ ids: value.ids, all: value.all === true });
        else if (value.type === "assignment" && Array.isArray(value.removed) && value.removed.length <= 60 &&
          value.removed.every((id: unknown) => typeof id === "string" && /^\d{1,20}$/.test(id))) onAssignment?.(value.removed);
        else if (value.type === "expired") { window.dispatchEvent(new Event("super:inbox-logout")); disconnect(); }
      } catch { /* Malformed frames are not UI state. */ }
    };
    current.onerror = () => { if (stream === current) schedule(); };
    watchdog = setInterval(() => { if (Date.now() - lastSignal > 45000) schedule(); }, 15000);
  };
  const wake = () => { if (document.hidden) disconnect(); else if (!stream) { clearTimeout(retry); open(); } };
  const logout = () => { stopped = true; disconnect(); };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  window.addEventListener("super:inbox-logout", logout);
  open();
  return () => { stopped = true; disconnect(); document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake); window.removeEventListener("super:inbox-logout", logout); };
}
