// The standalone web process serves both transfer requests and advisor streams.
// Never publish to a workspace-wide stream: the source receives only its own
// removed rows. The destination reloads its list with the usual access checks.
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
