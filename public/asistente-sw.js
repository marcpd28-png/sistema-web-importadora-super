// Notification delivery only. Never intercept requests or cache private chats.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const windows = async () => (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
  .filter(client => new URL(client.url).pathname === "/asistente");

function matches(client, binding, checkSound = false) {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = result => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(result);
    };
    const timeout = setTimeout(() => finish(false), 450);
    channel.port1.onmessage = event => finish(event.data === true);
    // A matching page can close or be discarded between matchAll and postMessage.
    try { client.postMessage({ type: "call-device", binding, checkSound }, [channel.port2]); }
    catch { finish(false); }
  });
}

self.addEventListener("push", event => {
  if (!event.data) return;
  event.waitUntil((async () => {
    const { id, binding, video, until, kind: type, testId } = event.data.json();
    if (type === "test" && uuid.test(testId) && uuid.test(binding) && until > Date.now()) {
      await self.registration.showNotification("Importaciones Super", {
        body: "Aviso de prueba recibido en este dispositivo.", tag: "super-alert-test",
        icon: "/icon.png", lang: "es-PE", renotify: true, data: { binding, kind: "message", testId },
      });
      const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const page of pages) {
        if (["/asistente", "/catalogo"].includes(new URL(page.url).pathname)) {
          page.postMessage({ type: "super-alert-received", testId });
        }
      }
      return;
    }
    const message = type === "message";
    if ((!message && !uuid.test(id)) || !uuid.test(binding) || !Number.isFinite(until)) return;
    const visible = (await windows().catch(() => [])).filter(client => client.visibilityState === "visible");
    const foreground = (await Promise.all(visible.map(client => matches(client, binding, !message)))).some(Boolean);
    const expired = until <= Date.now();
    if (message) {
      await self.registration.showNotification("Importaciones Super", {
        body: "Tu asesor te envió un mensaje. Toca para leerlo.",
        icon: "/icon.png", lang: "es-PE", tag: "super-advisor-message",
        data: { binding, kind: "message" },
        ...(foreground || expired ? { silent: true } : { renotify: true, vibrate: [180, 100, 180] }),
      });
      return;
    }
    const kind = video ? "Videollamada" : "Llamada de voz";
    await self.registration.showNotification(kind + " · Importaciones Super", {
      body: expired ? "Tienes una llamada perdida. Abre el chat para responder." : "Un asesor te está llamando. Toca para abrir el chat.",
      icon: "/icon.png", lang: "es-PE", tag: "super-incoming-call",
      data: { id, binding },
      ...(foreground || expired ? { silent: true } : { renotify: true, vibrate: [350, 200, 350, 500, 350] }),
    });
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const binding = event.notification.data?.binding;
  if (!uuid.test(binding)) return;
  event.waitUntil((async () => {
    for (const client of await windows().catch(() => [])) {
      if (await matches(client, binding)) {
        try { await client.focus(); return; } catch { /* Open a fresh window below. */ }
      }
    }
    // This random device reference cannot authorize a history request.
    const prefix = event.notification.data?.kind === "message" ? "mensaje" : "llamada";
    await self.clients.openWindow("/asistente#" + prefix + "=" + binding);
  })());
});
