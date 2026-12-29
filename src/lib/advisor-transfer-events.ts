// The standalone web process serves both transfer requests and advisor streams.
// Never publish to a workspace-wide stream: the source receives only its own
// removed rows. The destination reloads its list with the usual access checks.
// A shared invalidation carries no chat IDs or customer data. Each listener
// reloads through its own authorized scope, including after a release.
const queueState = globalThis as typeof globalThis & { queueListeners?: Map<string, Set<() => void>> };
const queues = queueState.queueListeners ??= new Map<string, Set<() => void>>();
export function watchSharedQueue(channel: string, reload: () => void) {
  const group = queues.get(channel) ?? new Set<() => void>();
  group.add(reload);
  queues.set(channel, group);
  return () => { group.delete(reload); };
}
export function notifySharedQueue(channel: string) {
  for (const reload of queues.get(channel) ?? []) reload();
}

type Listener = (removed: string[]) => void;
const shared = globalThis as typeof globalThis & { advisorTransfers?: Map<string, Set<Listener>> };
const listeners = shared.advisorTransfers ??= new Map<string, Set<Listener>>();

export function watchTransfers(userId: string, notify: Listener) {
  const group = listeners.get(userId) ?? new Set<Listener>();
  group.add(notify);
  listeners.set(userId, group);
  return () => {
    group.delete(notify);
    if (!group.size) listeners.delete(userId);
  };
}

export function notifyTransfer(source: string, target: string, ids: string[]) {
  for (const fn of listeners.get(source) ?? []) fn(ids);
  for (const fn of listeners.get(target) ?? []) fn([]);
}
