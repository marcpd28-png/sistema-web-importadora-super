// One user-initiated handoff per browser. Never persist a quote or retry the attachment.
let preparing = false;

async function prepare({ phone, filename, data }, sender) {
  const tab = await chrome.tabs.create({
    windowId: sender.tab.windowId,
    url: "https://web.whatsapp.com/send?phone=" + phone,
    active: true,
  });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const ready = await chrome.tabs.sendMessage(tab.id, { type: "ready", phone }, { frameId: 0 })
      .catch(() => null);
    if (ready?.documentKey) {
      return chrome.tabs.sendMessage(tab.id, {
        type: "attach", key: ready.documentKey, filename, data,
      }, { frameId: 0 });
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  return { message: "WhatsApp Web no cargó. Abre tu sesión y vuelve a intentarlo." };
}

chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab?.active ||
      request.type !== "prepare" || !/^[a-zA-Z0-9_-]{1,150}$/.test(request.id) ||
      !/^[1-9]\d{7,14}$/.test(request.phone) || !/^Cotizacion-[\w-]{1,80}\.pdf$/.test(request.filename) ||
      typeof request.data !== "string" || request.data.length > 16 * 1024 * 1024) return;
  const url = new URL(sender.url);
  if (url.origin !== "https://tiendavirtualsuper.com" ||
      !["/admin/quotes/", "/asesor/cotizaciones/"].some(base => url.pathname.replace(/\/$/, "") === base + request.id)) return;
  if (preparing) {
    reply({ message: "Ya se está preparando una cotización. Espera y revisa WhatsApp Web." });
    return;
  }
  preparing = true;
  prepare(request, sender)
    .catch(() => ({ message: "Se interrumpió la conexión. Revisa WhatsApp Web antes de reintentar." }))
    .then(reply)
    .finally(() => { preparing = false; });
  return true;
});
