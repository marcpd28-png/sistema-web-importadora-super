// Each session can prepare one first page. Neither a hit nor a miss grants access.
// The caller checks the current assignment both before taking a page and after awaiting it.
const lifetimeMs = 1500;
const capacity = 32;

export function createPreparedHistories<T>() {
  type Entry = { key: string; expires: number; result: Promise<T>; timer: ReturnType<typeof setTimeout> };
  const pages = new Map<string, Entry>();
  const remove = (scope: string) => {
    const current = pages.get(scope);
    if (current) clearTimeout(current.timer);
    pages.delete(scope);
  };
  return {
    prepare(scope: string, key: string, result: Promise<T>) {
      remove(scope);
      if (pages.size >= capacity) remove(pages.keys().next().value!);
      const expire = () => { if (pages.get(scope)?.result === result) remove(scope); };
      const timer = setTimeout(expire, lifetimeMs);
      timer.unref?.();
      pages.set(scope, { key, expires: Date.now() + lifetimeMs, result, timer });
      void result.catch(expire);
    },
    take(scope: string, key: string) {
      const page = pages.get(scope);
      if (!page || page.key !== key) return;
      remove(scope);
      if (Date.now() < page.expires) return page.result;
    },
  };
}
