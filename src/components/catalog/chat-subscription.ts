// The browser permission may outlive the endpoint. Only repair a previously
// authorized device, never infer consent from Notification.permission alone.
export async function chatSubscription(
  manager: PushManager, publicKey: string, allowed: () => boolean,
) {
  if (!/^[\w-]{87}$/.test(publicKey)) throw new Error("invalid_push_key");
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "="), c => c.charCodeAt(0));
  if (key[0] !== 4) throw new Error("invalid_push_key");
  const current = await manager.getSubscription();
  if (!allowed()) return null;
  if (current) {
    const previous = current.options?.applicationServerKey;
    const changed = previous && (previous.byteLength !== key.byteLength ||
      !new Uint8Array(previous).every((byte, i) => byte === key[i]));
    const expired = current.expirationTime != null && current.expirationTime <= Date.now();
    if (!changed && !expired) return current;
    await current.unsubscribe();
    if (!allowed()) return null;
  }
  return manager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}
