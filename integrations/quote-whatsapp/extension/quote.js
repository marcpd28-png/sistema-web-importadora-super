(() => {
  const path = /^\/(?:admin\/quotes|asesor\/cotizaciones)\/([a-zA-Z0-9_-]{1,150})\/?$/;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button";
  button.style.cssText = "background:#075e54;color:white;font-weight:650;gap:8px";
  const notice = document.createElement("small");
  notice.role = "status";
  notice.style.cssText = "flex-basis:100%;font-size:14px";
  notice.hidden = true;
  let current;
  let busy = false;

  function readQuote() {
    const id = location.pathname.match(path)?.[1];
    if (!id) return;
    const toolbar = document.querySelector(".admin-quote-detail-top");
    const url = "/api/admin/quotes/" + id + "/document";
    const number = document.querySelector(".admin-quote-detail-hero h1")?.textContent.trim();
    if (!number || !toolbar?.querySelector('a[href="' + url + '"]')) return;
    const tel = [...document.querySelectorAll(".admin-quote-detail-card dt")]
      .find(el => el.textContent.trim() === "Teléfono")?.nextElementSibling?.textContent;
    const raw = tel?.trim().replace(/[ ()-]/g, "");
    if (!raw || !/^(?:(?:\+?51)?9\d{8}|\+(?!51)[1-9]\d{7,14})$/.test(raw)) return;
    const phone = /^9\d{8}$/.test(raw) ? "51" + raw : raw.replace(/^\+/, "");
    const filename = "Cotizacion-" + number.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) + ".pdf";
    return { toolbar, url, phone, filename, id };
  }

  function same(a, b) {
    return a && b && a.id === b.id && a.phone === b.phone && a.filename === b.filename;
  }

  function status(text) {
    notice.hidden = !text;
    notice.textContent = text;
  }

  function render() {
    const quote = readQuote();
    if (!quote) {
      button.remove();
      notice.remove();
      current = undefined;
      return;
    }
    if (same(current, quote) && button.parentNode === quote.toolbar) return;
    current = quote;
    status("");
    button.title = "Preparar " + quote.filename + " para +" + quote.phone + " sin enviarlo";
    const icon = quote.toolbar.querySelector('button[aria-haspopup="dialog"] svg')?.cloneNode(true);
    button.replaceChildren(...(icon ? [icon] : []), "Adjuntar en WhatsApp Web");
    quote.toolbar.append(button, notice);
  }

  async function pdfData(quote) {
    const response = await fetch(quote.url, {
      mode: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(22000),
    });
    if (response.status !== 200 || response.headers.get("content-type") !== "application/pdf" ||
        !response.headers.get("content-disposition")?.includes('filename="' + quote.filename + '"')) throw Error();
    const blob = await response.blob();
    if (blob.size > 12 * 1024 * 1024 || await blob.slice(0, 5).text() !== "%PDF-" ||
        !(await blob.slice(-1024).text()).includes("%%EOF")) throw Error();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  button.addEventListener("click", async event => {
    const quote = readQuote();
    if (!event.isTrusted || busy || !same(quote, current)) return;
    busy = button.disabled = true;
    status("Preparando el PDF original del ERP…");
    try {
      const data = await pdfData(quote);
      if (!same(quote, readQuote()) || document.hidden) {
        status("La vista cambió. Revisa la cotización y vuelve a intentarlo.");
        return;
      }
      status("Comprobando el destinatario en WhatsApp Web…");
      const result = await chrome.runtime.sendMessage({
        type: "prepare", id: quote.id, phone: quote.phone, filename: quote.filename, data,
      });
      if (same(quote, current)) status(result?.message || "Revisa la pestaña de WhatsApp antes de reintentar.");
    } catch {
      if (same(quote, current)) status("No se pudo preparar el PDF. Revisa tu sesión y recarga la cotización.");
    } finally {
      busy = button.disabled = false;
    }
  });

  // Next.js also changes routes without reloading the document.
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled || (!current && !path.test(location.pathname))) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; render(); });
  }).observe(document.body, { childList: true, subtree: true });
  render();
})();
