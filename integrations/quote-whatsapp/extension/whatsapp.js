(() => {
  const phone = new URL(location.href).searchParams.get("phone");
  if (!/^\/send\/?$/.test(location.pathname) || !/^[1-9]\d{7,14}$/.test(phone)) return;
  const key = crypto.randomUUID();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const changed = "El chat cambió. No se adjuntó el PDF.";
  const blocked = {
    changed,
    interrupted: "Se detectó actividad durante la preparación. No se adjuntó el PDF.",
    hidden: "Mantén WhatsApp en primer plano. No se adjuntó el PDF.",
    wrong: "El número del chat no coincide. No se adjuntó el PDF.",
    draft: "El chat tiene otro borrador. No se adjuntó el PDF.",
    dialog: "Hay una ventana abierta en WhatsApp. No se adjuntó el PDF.",
    focus: "El editor no está activo. No se adjuntó el PDF.",
  };
  const unknown = "No pude verificar el número del cliente. Usa la opción manual en la cotización.";
  const review = "Revisa la vista previa en WhatsApp antes de intentar adjuntar de nuevo.";
  let used = false;

  function banner(text) {
    const el = document.createElement("div");
    el.role = "status";
    el.style.cssText = "position:fixed;z-index:2147483647;top:12px;left:50%;transform:translateX(-50%);padding:12px 18px;border-radius:14px;background:#075e54;color:white;font:600 14px/1.4 system-ui;pointer-events:none;max-width:80vw;box-shadow:0 3px 18px #0003";
    el.textContent = "Super · " + text;
    document.documentElement.append(el);
    return el;
  }

  function chat() {
    const main = document.querySelector("#main");
    const header = main?.querySelector("header");
    const editor = main?.querySelector('footer [contenteditable="true"][role="textbox"],footer [contenteditable="true"][data-lexical-editor]');
    const title = header?.querySelector('[data-testid="conversation-info-header-chat-title"],span[dir][title],span[title],span[dir="auto"]');
    const name = (title?.getAttribute("title") || title?.textContent || "").trim();
    const label = editor?.getAttribute("aria-label") || "";
    if (name && editor?.getClientRects().length) return { main, header, editor, title, name, label };
  }

  const digits = text => text.replace(/[\s()+\u200e\u200f\u202a-\u202e-]/g, "");
  function identity({ main, name, label }) {
    if (/\b(grupo|group|comunidad|community)\b/i.test(label)) return "wrong";
    const ids = new Set();
    for (const row of main.querySelectorAll("[data-id]")) {
      const match = row.dataset.id.match(/^(?:true|false)_(\d+(?:-\d+)?)@(c\.us|s\.whatsapp\.net|g\.us)_/);
      if (match) ids.add(match[2] === "g.us" ? "group" : match[1]);
    }
    if (ids.size && (ids.size !== 1 || !ids.has(phone))) return "wrong";
    const value = digits(name);
    const editorNumber = label.match(/\+[\d ()\u200e\u200f-]{8,}$/)?.[0];
    if (editorNumber && digits(editorNumber) !== phone) return "wrong";
    if (/^\d{8,15}$/.test(value)) return value === phone ? "match" : "wrong";
    return editorNumber || ids.has(phone) ? "match" : "unknown";
  }

  // Saved contacts may have a name in the header and no phone-based message IDs.
  async function verifyContact(info, check) {
    const status = identity(info);
    if (status !== "unknown") return status === "match";
    const panelSelector = '[data-testid="drawer-right"],[data-testid="contact-info-drawer"],[data-testid="contact-info"],#app [role="region"][aria-label*="contact" i]';
    if (document.querySelector(panelSelector)) return false;
    info.title.click();
    for (let i = 0; i < 24; i++) {
      await wait(125);
      check();
      const panel = document.querySelector(panelSelector);
      if (!panel || !panel.getClientRects().length) continue;
      const found = panel.innerText.includes(info.name) &&
        [...panel.querySelectorAll('span[dir],span[title],a[href^="tel:"]')]
          .some(el => el.getClientRects().length && digits(el.textContent) === phone);
      if (found) {
        panel.querySelector('button[aria-label="Cerrar"],button[aria-label="Close"],[data-icon="x"]')?.click();
        return true;
      }
    }
    return false;
  }

  function documentInput(root) {
    return [...root.querySelectorAll('input[type="file"]:not([disabled])')].find(input =>
      !input.hasAttribute("capture") && ["*", "*/*", "application/pdf", ".pdf"].includes(input.accept.trim()));
  }

  async function attach(request) {
    const notification = banner("Abriendo el chat del cliente…");
    let interrupted = false;
    let delivered = false;
    const interrupt = e => { if (e.isTrusted) interrupted = true; };
    const events = ["pointerdown", "keydown", "paste", "drop"];
    for (const event of events) window.addEventListener(event, interrupt, true);
    try {
      const deadline = Date.now() + 45000;
      const number = request.filename.slice("Cotizacion-".length, -".pdf".length);
      const greeting = "Hola, te comparto la cotización " + number + " en PDF.";
      // WhatsApp can remount the composer while restoring a draft during startup.
      let info;
      let stableSince;
      const sameChat = (a, b) => a && b && a.header === b.header && a.editor === b.editor &&
        a.name === b.name && a.label === b.label;
      const hasDialog = () => [...document.querySelectorAll('[data-testid="media-editor"],[data-testid="media-preview"],[role="dialog"]')]
        .some(el => el.getClientRects().length && el.getAttribute("aria-hidden") !== "true");
      while (!interrupted && Date.now() < deadline) {
        const next = chat();
        if (!sameChat(info, next) || hasDialog()) stableSince = Date.now();
        info = next;
        if (info && Date.now() - stableSince >= 1000) break;
        await wait(200);
      }
      if (interrupted) return blocked.interrupted;
      if (Date.now() >= deadline && hasDialog()) return blocked.dialog;
      if (Date.now() >= deadline) info = null;
      if (!info) return "No se pudo abrir el chat. Verifica tu sesión y el número en WhatsApp Web.";
      const check = () => {
        const live = chat();
        const draft = live?.editor.innerText.replace(/[\u200b\ufeff]/g, "").trim();
        if (interrupted) throw Error(blocked.interrupted);
        if (document.hidden) throw Error(blocked.hidden);
        if (!sameChat(live, info)) throw Error(changed);
        if (identity(live) === "wrong") throw Error(blocked.wrong);
        if ((draft && draft !== greeting) || live.editor.querySelector("img,video,audio")) throw Error(blocked.draft);
        if (hasDialog()) throw Error(blocked.dialog);
      };
      check();
      if (!await verifyContact(info, check)) return unknown;
      check();
      const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(request.data) :
        Uint8Array.from(atob(request.data), char => char.charCodeAt(0));
      const file = new File([bytes], request.filename, { type: "application/pdf" });
      const files = new DataTransfer();
      files.items.add(file);

      // Prefer WhatsApp's document input. Never click a file picker or the send control.
      let input = documentInput(info.main);
      if (!input && !info.editor.hasAttribute("data-lexical-editor")) {
        const plus = info.main.querySelector('footer [data-icon="plus-rounded"],footer [data-icon="plus"],footer [data-icon="clip"],footer [aria-label="Adjuntar"],footer [aria-label="Attach"]');
        if (plus) {
          plus.click();
          for (let i = 0; i < 8 && !input; i++) {
            await wait(100);
            check();
            input = documentInput(document);
          }
          if (!input) plus.click();
        }
      }
      check();
      notification.textContent = "Super · Preparando vista previa…";
      if (input) {
        input.files = files.files;
        delivered = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        info.editor.focus();
        check();
        if (document.activeElement !== info.editor) return blocked.focus;
        delivered = true;
        info.editor.dispatchEvent(new ClipboardEvent("paste", {
          bubbles: true, cancelable: true, clipboardData: files,
        }));
      }
      // A delayed preview must not trigger a second attachment.
      for (let i = 0; i < 50; i++) {
        await wait(160);
        const preview = document.querySelector('[data-testid="media-editor"],[data-testid="media-preview"],[role="dialog"]');
        const visibleFile = [...document.querySelectorAll('[title],span[dir],div[dir],img[alt],[role="tab"][aria-selected="true"]')].some(el =>
          el.getClientRects().length && (el.title === file.name || el.alt === file.name ||
            el.getAttribute("aria-label")?.split(", ")[1] === file.name || el.textContent.trim() === file.name) &&
          !el.closest('[data-id],#pane-side'));
        const sendIcon = [...document.querySelectorAll('[data-icon="send"],[data-icon="wds-ic-send-filled"],[aria-label="Enviar"],[aria-label="Send"],[aria-label="Enviar 1 seleccionado"],[aria-label="Send 1 selected"]')]
          .some(el => el.getClientRects().length && !el.closest("#main footer"));
        if (sendIcon && (visibleFile || preview?.innerText.includes(file.name)))
          return "PDF preparado. Revisa el destinatario y pulsa Enviar.";
      }
      return review;
    } catch (error) {
      return delivered ? review : Object.values(blocked).includes(error.message) ? error.message : unknown;
    } finally {
      notification.remove();
      for (const event of events) window.removeEventListener(event, interrupt, true);
    }
  }

  chrome.runtime.onMessage.addListener((request, sender, reply) => {
    if (sender.id !== chrome.runtime.id || used) return;
    if (request.type === "ready" && request.phone === phone) {
      reply({ documentKey: key });
      return;
    }
    if (request.type !== "attach" || request.key !== key) return;
    used = true;
    attach(request).then(message => {
      const note = banner(message);
      setTimeout(() => note.remove(), 6000);
      reply({ message });
    });
    return true;
  });
})();
