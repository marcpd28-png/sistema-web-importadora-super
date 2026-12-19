/** Intent is local to one mounted inbox. No messages or permissions are stored here. */
export function createHistoryIntent() {
  let target: string | undefined;
  let token: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastStart = -Infinity;
  let stale: string | undefined;

  function cancel(id?: string) {
    if (id && id !== target) return;
    clearTimeout(timer);
    target = token = undefined;
  }
  function schedule(id: string, delay: number, start: (id: string, token: string) => void) {
    if (target === id && token && Date.now() - lastStart < 1500) return;
    cancel();
    target = id;
    const run = () => {
      if (target !== id || Date.now() - lastStart < 900) return;
      lastStart = Date.now();
      token = crypto.randomUUID();
      start(id, token);
    };
    if (delay) timer = setTimeout(run, delay);
    else run();
  }
  return {
    schedule,
    cancel,
    invalidate(event: { all: boolean; ids: string[] }) {
      if (!target || (!event.all && !event.ids.includes(target))) return;
      if (token) stale = target;
      cancel();
    },
    consume(id: string) {
      const intent = target === id && Date.now() - lastStart < 1500 ? token : undefined;
      const fresh = stale === id;
      if (fresh) stale = undefined;
      cancel();
      return { intent: fresh ? undefined : intent, fresh };
    },
  };
}
