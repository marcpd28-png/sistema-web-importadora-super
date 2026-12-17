/** Poll after completion, backing off failures without queuing overlapping work. */
export function createInboxPoller({
  run, intervalMs, enabled = () => true, onError = () => {}, initialDelayMs = 0, spreadMs = 0,
}: {
  run: () => Promise<boolean | void>;
  intervalMs: number;
  enabled?: () => boolean;
  onError?: (error: unknown) => void;
  initialDelayMs?: number;
  spreadMs?: number;
}) {
  let stopped = false;
  let busy = false;
  let failures = 0;
  let retryAt = 0;
  let lastStarted = 0;
  let timer: ReturnType<typeof setTimeout>;
  const schedule = (delay: number) => {
    clearTimeout(timer);
    // Stagger background refreshes after a shared start or recovery.
    const spread = delay > 0 ? Math.round(Math.random() * spreadMs) : 0;
    if (!stopped) timer = setTimeout(() => void tick(), delay + spread);
  };
  const tick = async () => {
    if (stopped || busy) return;
    if (!enabled()) { schedule(intervalMs); return; }
    busy = true;
    lastStarted = Date.now();
    try {
      failures = await run() === false ? failures + 1 : 0;
    } catch (error) {
      failures++;
      if (!stopped) onError(error);
    } finally {
      busy = false;
      const delay = Math.min(60_000, intervalMs * 2 ** Math.min(failures, 3));
      retryAt = failures ? Date.now() + delay : 0;
      schedule(delay);
    }
  };
  schedule(initialDelayMs);
  return {
    wake() {
      if (stopped || busy || !enabled() || Date.now() - lastStarted < 1000) return;
      schedule(Math.max(0, retryAt - Date.now()));
    },
    stop() { stopped = true; clearTimeout(timer); },
  };
}
