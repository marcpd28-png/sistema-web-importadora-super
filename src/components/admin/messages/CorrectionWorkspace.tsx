"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { TeachButton } from "./BotStudio";
import { Check, ListChecks, RefreshCw, Search, X } from "lucide-react";
import type { previewCorrection } from "@/lib/bot-corrections/service";
import { SocialImageAttachment } from "./SocialImageAttachment";
import { unreadChanged } from "./use-unread-counts";
import styles from "./CorrectionWorkspace.module.css";

const tabs = { PENDING: "Pendientes", ACCEPTED: "Activas", REJECTED: "Rechazadas", REVOKED: "Desactivadas" };
type Status = keyof typeof tabs;
type Item = {
  id: string; channel: string; createdAt: string; status: Status; original: string;
  rule: string | null; preview: string | null;
};
type Chat = { channel: string; conversationId: string };
type Proposal = Awaited<ReturnType<typeof previewCorrection>>;
const date = new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const channelName = (channel: string) => channel === "messenger" ? "Messenger" : "TikTok";

async function request<T>(query: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/admin/bot-corrections" + query, {
    cache: "no-store", signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "La revisión no está disponible.");
  return data;
}

function CaseReview({ item, onDone }: { item: Item; onDone: (notice: string) => void }) {
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const pending = item.status === "PENDING";
  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    request<Proposal>("?id=" + item.id, undefined, controller.signal)
      .then(value => { if (!controller.signal.aborted) setProposal(value); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [item.id, pending, retry]);

  async function decide(action: "accept" | "reject" | "revoke") {
    setBusy(true);
    try {
      await request("", { action, id: item.id, ...(action === "accept" ? { revision: proposal?.revision } : {}) });
      onDone(action === "accept" ? "Corrección activa para futuros chats." : action === "reject" ? "Caso rechazado. El bot sigue igual." : "Regla desactivada.");
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }

  const rule = proposal?.rule || item.rule;
  return <article className={styles.detail}>
    <div className={styles.line}><strong>{channelName(item.channel)} · {date.format(new Date(item.createdAt))}</strong>
      {proposal && <span>{proposal.count} mensajes revisados</span>}
    </div>
    {proposal && <section className={styles.clues}>
      <h3>Mensajes relevantes</h3>
      {proposal.evidence.map(turn => <div key={turn.id}>
        <time>{date.format(new Date(turn.at))}</time>
        {turn.imageUrl && <SocialImageAttachment className={styles.photo} url={turn.imageUrl} name="Foto de la consulta" recent />}
        <p><strong>{turn.role === "assistant" ? "Tienda" : "Cliente"}{turn.image ? " · Foto" : ""}</strong> {turn.text}</p>
      </div>)}
    </section>}
    <section><h3>Respuesta original</h3><p>{item.original}</p></section>
    {pending && !proposal && !error && <p role="status">Leyendo el chat completo y consultando el catálogo…</p>}
    {rule && <section className={styles.proposal}>
      <h3>{pending ? "Cambio sugerido" : "Regla revisada"} · {channelName(item.channel)}</h3>
      <strong>{rule}</strong>
      {proposal && <p>{proposal.reason}</p>}
      <h3>Ejemplo para un futuro chat</h3>
      <p className={styles.reply}>{proposal?.preview || item.preview}</p>
    </section>}
    {error && <div role="alert">{error} <button type="button" onClick={() => {
      setError(""); setProposal(null); setRetry(value => value + 1);
    }}>Volver a analizar</button></div>}
    {proposal?.alreadyActive && <p>Ya hay una regla activa para este caso. Puedes descartar el duplicado.</p>}
    <div className={styles.line}>
      {pending && <>
        <button className={styles.primary} type="button" disabled={busy || !proposal || Boolean(error) || proposal.alreadyActive} onClick={() => void decide("accept")}><Check size={17} /> Aceptar corrección</button>
        <TeachButton label="Escribir mi respuesta" seed={{channel:item.channel,correctionId:item.id,
          question:proposal?.evidence.findLast(m=>m.role==="user" && !!m.text)?.text,
          reply:proposal?.preview??"",image:true}}/>
        <button type="button" disabled={busy} onClick={() => void decide("reject")}><X size={17} /> {proposal?.alreadyActive ? "Descartar duplicado" : "Rechazar"}</button>
      </>}
      {item.status === "ACCEPTED" && <button type="button" disabled={busy} onClick={() => void decide("revoke")}>Desactivar regla</button>}
    </div>
  </article>;
}

export function CorrectionWorkspace({ chat }: { chat?: Chat }) {
  const [status, setStatus] = useState<Status>("PENDING");
  const [offset, setOffset] = useState(0);
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState<{ items: Item[]; more: boolean } | null>(null);
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const current = page?.items.find(item => item.id === selected) ?? page?.items[0];
  const query = new URLSearchParams({ status, offset: String(offset), ...chat }).toString();
  useEffect(() => {
    const controller = new AbortController();
    request<{ items: Item[]; more: boolean }>("?" + query, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [query, version]);

  function reload(nextStatus: Status, start = 0, message = "") {
    if (message) window.dispatchEvent(new Event(unreadChanged));
    setError(""); setPage(null); setSelected(""); setStatus(nextStatus);
    setOffset(start); setNotice(message); setVersion(value => value + 1);
  }
  async function scan() {
    setScanning(true);
    try {
      const result = await request<{ count: number; found: number }>("", { action: "scan", ...chat });
      reload("PENDING", 0, `Se revisaron ${result.count} mensajes. ${result.found === 1 ? "Se encontró 1 caso" : `Se encontraron ${result.found} casos`} en el historial, incluidos los ya revisados.`);
    } catch (e) { setError((e as Error).message); }
    finally { setScanning(false); }
  }

  return <div className={styles.workspace}>
    <header>
      <div className={styles.line}><h1><ListChecks size={24} /> Correcciones de Super Bot</h1><Link href="/admin/mensajes/automatizaciones">Respuestas automáticas y segmentos</Link></div>
      <p>Solo las reglas que aceptes se usarán en futuros chats del mismo canal. No se envían mensajes desde esta pantalla.</p>
      {chat && <div className={styles.line}>
        <button className={styles.primary} type="button" disabled={scanning} onClick={() => void scan()}><Search size={16} />{scanning ? "Analizando…" : "Analizar este chat completo"}</button>
        <Link href="/admin/mensajes/correcciones">Ver todos los chats</Link>
      </div>}
    </header>
    <div className={styles.line}>
      {Object.entries(tabs).map(([key, label]) => <button key={key} type="button" aria-pressed={key === status} onClick={() => reload(key as Status)}>{label}</button>)}
      <button type="button" aria-label="Actualizar casos" onClick={() => reload(status, offset)}><RefreshCw size={16} /></button>
    </div>
    {error && <div role="alert">{error}</div>}
    {notice && <p role="status">{notice}</p>}
    {!page && !error && <p role="status">Cargando casos…</p>}
    {page && !current && <p>No hay correcciones {tabs[status].toLowerCase()} {chat ? "en este chat" : "por ahora"}. {status === "PENDING" && !chat && "También puedes abrir un chat de Messenger o TikTok y elegir Correcciones para revisar fotos anteriores."}</p>}
    {page && <div className={styles.columns}>
      <aside>
        {page.items.map((item, index) => <button key={item.id} type="button" aria-pressed={item.id === current?.id} onClick={() => setSelected(item.id)}>
          <strong>{offset + index + 1}. {channelName(item.channel)}</strong>
          <time>{date.format(new Date(item.createdAt))}</time>
          <span>{item.rule || item.original.split(".")[0]}</span>
        </button>)}
        <div className={styles.line}>
          {offset > 0 && <button type="button" onClick={() => reload(status, offset - 20)}>Anterior</button>}
          {page.more && <button type="button" onClick={() => reload(status, offset + 20)}>Siguiente</button>}
        </div>
      </aside>
      {current && <CaseReview key={current.id} item={current} onDone={message => reload(status, offset, message)} />}
    </div>}
  </div>;
}
