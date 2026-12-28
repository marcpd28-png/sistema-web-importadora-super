"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { readStoreVisitorProfile } from "@/lib/store-visitor-profile";
import { webSession } from "@/lib/web-assistant-session";
import s from "./page.module.css";
const endpoint = "/api/shop-assistant/after-sales";
type Case = { number: string; status: string; verified?: boolean; next?: string };
export default function AfterSalesPage() {
  const [hasContact, setHasContact] = useState(false);
  const [session, setSession] = useState("");
  const [last, setLast] = useState<Case | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef("");
  useEffect(() => {
    const id = webSession(() => crypto.randomUUID(), null);
    const ctrl = new AbortController();
    fetch(endpoint, { headers: { "x-web-session": id }, cache: "no-store", signal: ctrl.signal })
      .then((res) => res.json())
      .then((data) => {
        if (!ctrl.signal.aborted) setHasContact(data.hasContact === true);
        if (!ctrl.signal.aborted && data.last) setLast((v) => v ?? data.last);
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setSession(id);
      });
    return () => ctrl.abort();
  }, []);
  return (
    <main className={s.page}>
      <section>
        <Link href="/asistente">← Volver al chat</Link>
        <h1>Ayuda con tu compra</h1>
        {last && (
          <aside role="status">
            <strong>
              Caso {last.number} · {last.status}
            </strong>
            <p>
              Guarda este número. Puedes revisar la respuesta en el chat de este navegador. El registro queda pendiente de
              evaluación técnica.
            </p>
            <p>{last.verified ? "Tu compra web está verificada. El cambio sigue pendiente de evaluación." : "La compra aún requiere verificación del comprobante."}</p>
            {last.next && <p>{last.next}</p>}
            <Link href="/asistente">Abrir mi chat →</Link>
          </aside>
        )}
        {!sent && (
          <>
            <p>
              Ten a mano tu comprobante. Si hiciste la compra con tu cuenta web, inicia sesión y usa el número del pedido y el
              código exacto del producto para verificarla.
            </p>
            <p>Indica qué sucede al encender o usar el producto y desde cuándo. Si notas daños, evita seguir probándolo.</p>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                if (!session || busy) return;
                const { name, phone, ...data } = Object.fromEntries(new FormData(event.currentTarget));
                request.current ||= crypto.randomUUID();
                setBusy(true);
                setError("");
                try {
                  let sessionId = session;
                  if (!hasContact) {
                    const saved = await fetch("/api/shop-assistant/contact", {
                      method: "POST", headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ sessionId, contact: { name, phone }, remember: true }),
                    });
                    if (!saved.ok) {
                      setError((await saved.json()).error || "Revisa tus datos de contacto.");
                      return;
                    }
                    const { resumedSession } = await saved.json();
                    if (resumedSession) {
                      sessionId = webSession(() => resumedSession, null, true);
                      setSession(sessionId);
                    }
                    setHasContact(true);
                  }
                  const response = await fetch(endpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ ...data, source: new URLSearchParams(location.search).get("origen") || "web", sessionId, requestId: request.current }),
                  });
                  const value = await response.json();
                  if (!response.ok || !value.number) {
                    setError(value.error || "No se pudo confirmar el registro. Reintenta en un momento.");
                    return;
                  }
                  setLast({ number: value.number, status: "Registrado",verified:value.verified,next:value.next });
                  setSent(true);
                } catch {
                  setError("No se pudo confirmar el registro. Reintenta con los mismos datos.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {session && !hasContact && <>
                <label>Nombre (obligatorio)
                  <input name="name" required minLength={2} maxLength={100} autoComplete="name" defaultValue={readStoreVisitorProfile()?.name} />
                </label>
                <label>Celular o WhatsApp (obligatorio)
                  <input name="phone" type="tel" required maxLength={30} autoComplete="tel" defaultValue={readStoreVisitorProfile()?.phone} />
                </label>
              </>}
              <label>
                Producto o código
                <input name="product" required minLength={2} maxLength={96} />
              </label>
              <label>
                Número de pedido o comprobante
                <input name="receipt" required minLength={2} maxLength={96} />
              </label>
              <label>
                Tipo de falla
                <select name="issue" defaultValue="other">
                  <option value="other">Otro problema de funcionamiento</option>
                  <option value="power">No enciende</option>
                  <option value="charge">Carga o batería</option>
                  <option value="connection">Conexión</option>
                  <option value="damage">Daño o sobrecalentamiento</option>
                </select>
              </label>
              <label>
                ¿Qué falla has observado?
                <textarea name="fault" required minLength={8} maxLength={500} rows={4} />
              </label>
              <label>
                ¿Qué deseas solicitar?
                <select name="action">
                  <option>Revisión</option>
                  <option>Cambio</option>
                </select>
              </label>
              <small>
                Evita datos personales y bancarios. La tienda verificará la compra y la falla antes de autorizar un cambio.
              </small>
              {error && <p role="alert">{error}</p>}
              <button disabled={!session || busy}>{busy ? "Registrando…" : "Registrar solicitud"}</button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
