/** Share pending reads only. A completed response is never a permission cache. */
export function createInboxSingleFlight() {
  const pending = new Map<string, Promise<unknown>>();
  return {
    inFlight(key: string) { return pending.get(key); },
    run<T>(key: string, read: () => Promise<T>, fresh = false): Promise<T> {
      const existing = pending.get(key);
      if (!fresh && existing) return existing as Promise<T>;
      const operation = Promise.resolve().then(read).finally(() => {
        // An earlier read must not remove a newer read started after a send.
        if (pending.get(key) === operation) pending.delete(key);
      });
      pending.set(key, operation);
      return operation;
    },
  };
}
