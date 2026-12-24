"use client";

import { useState } from "react";
import { PhoneMissed } from "lucide-react";

type Attempt = {
  id: string;
  conversationId: string;
  video: boolean;
  startedAt: string;
  conversation: { contact: { name: string; phone: string | null } };
};

export function MissedWebCalls({ href }: { href: string }) {
  const [calls, setCalls] = useState<Attempt[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/admin/conversations/missed-calls", { cache: "no-store" });
      if (!response.ok) throw Error();
      setCalls(await response.json());
    } catch {
      setError("No se pudo consultar el historial. Intenta nuevamente.");
    } finally {
      setLoading(false);
    }
  }
  return <details className="panel-section" onToggle={event => { if (event.currentTarget.open) void load(); }}>
    <summary><PhoneMissed size={16} /> Llamadas perdidas</summary>
    <button type="button" className="btn btn-outline" disabled={loading} onClick={() => void load()}>Actualizar</button>
    {loading && <p role="status">Consultando llamadas…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && calls?.length === 0 && <p>No hay llamadas perdidas registradas.</p>}
    {!!calls?.length && <ul style={{ maxHeight: 220, overflow: "auto" }}>
      {calls.map(call => <li key={call.id}>
        <a href={href + "?chat=" + encodeURIComponent(call.conversationId)}>{call.conversation.contact.name}</a>
        {" · "}{call.video ? "Videollamada" : "Voz"}{" · "}
        <time dateTime={call.startedAt}>{new Date(call.startedAt).toLocaleString("es-PE", { timeZone: "America/Lima" })}</time>
        {call.conversation.contact.phone && /^\+?\d{9,16}$/.test(call.conversation.contact.phone) &&
          <> · <a href={"tel:" + call.conversation.contact.phone}>Llamar al celular</a></>}
      </li>)}
    </ul>}
  </details>;
}
