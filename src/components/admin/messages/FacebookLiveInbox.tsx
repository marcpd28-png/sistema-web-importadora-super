"use client";

import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleDashed, RefreshCw } from "lucide-react";
import type { FacebookCommentMessage, FacebookCommentPost, FacebookCommentThread, FacebookCommentsStatus } from "@/lib/facebook-comments";
import styles from "./FacebookCommentsInbox.module.css";

const endpoint = "/api/admin/facebook-comments";
const permissionLabels: Record<string, string> = {
  pages_read_user_content: "Leer comentarios de clientes",
  pages_manage_engagement: "Responder como página",
  pages_read_engagement: "Consultar publicaciones",
  pages_manage_metadata: "Recibir eventos de Facebook",
  pages_show_list: "Seleccionar la página",
};
type List = { data: FacebookCommentThread[]; nextPage: number | null };
type Thread = { data: FacebookCommentMessage[]; nextCursor: string | null };
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const result = await fetch(endpoint + url, { cache: "no-store", ...init });
  const body = await result.json().catch(() => ({}));
  if (!result.ok) throw Error(body.error || "No se pudieron consultar los comentarios.");
  return body as T;
}

export function FacebookLiveInbox() {
  const [connection, setConnection] = useState<FacebookCommentsStatus>();
  const [connectionError, setConnectionError] = useState("");
  const [checking, setChecking] = useState(true);
  const [list, setList] = useState<List>();
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const selected = list?.data.find(thread => thread.id === selectedId);
  useEffect(() => {
    const controller = new AbortController();
    void api<FacebookCommentsStatus>("?action=status", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setConnection(value); setConnectionError(""); } })
      .catch(reason => { if (!controller.signal.aborted) setConnectionError(reason.message); })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => {
    if (!connection?.ready) return;
    const controller = new AbortController();
    void api<List>("?" + new URLSearchParams({ page: String(page), status: filter }), { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) { setList(value); setError(""); } })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [connection?.ready, revision, page, filter]);

  function refresh() { setChecking(true); setRevision(value => value + 1); }
  return <section className={`${styles.workspace} ${styles.live}`}>
    <header className={styles.header}><div><h1>Comentarios de Facebook</h1><p>{connection?.pageName ?? "Importaciones Super"}</p></div>
      <button type="button" className={styles.connectionButton} onClick={refresh} disabled={checking}>
        <RefreshCw size={16} />{checking ? "Comprobando…" : "Actualizar conexión"}
      </button>
    </header>
    {connectionError && <p className={styles.previewNotice} role="alert">{connectionError}</p>}
    {connection && !connectionError && !connection.ready && <div className={styles.setup} role="status">
      <h2>Completa la conexión con Facebook</h2>
      {!connection.tokenValid && <p>Renueva la autorización de la página.</p>}
      {connection.missingPermissions.length > 0 && <>
        <p>Estos permisos faltan en la conexión de {connection.pageName}.</p>
        <ul>{connection.missingPermissions.map(key => <li key={key}>
          <strong>{permissionLabels[key] ?? key}</strong> <code>{key}</code>
        </li>)}</ul>
      </>}
      <p className={styles.eventState}>
        {connection.appFeedSubscribed && connection.pageFeedSubscribed ? <CircleCheck size={18}/> : <CircleDashed size={18}/>}
        {connection.appFeedSubscribed && connection.pageFeedSubscribed
          ? "Eventos de comentarios activos en la app y la página."
          : `Revisa la suscripción a feed en ${[!connection.appFeedSubscribed && "la app", !connection.pageFeedSubscribed && "la página"].filter(Boolean).join(" y ")}.`}
      </p>
      <p>Vuelve a conectar la misma página en Messenger y acepta los permisos. Si no aparecen,
        revisa el caso de uso de páginas en Meta. Después pulsa «Actualizar conexión».</p>
      <div>
        {connection.reconnectUrl.startsWith("https://chatbot.tiendavirtualsuper.com/") &&
          <a href={connection.reconnectUrl} target="_blank" rel="noreferrer">Reconectar página</a>}
        {/^[0-9]+$/.test(connection.appId) && <a href={`https://developers.facebook.com/apps/${connection.appId}/`}
          target="_blank" rel="noreferrer">Revisar app en Meta ↗</a>}
      </div>
      <small>Última consulta · {new Date(connection.checkedAt).toLocaleString("es-PE", { timeZone: "America/Lima" })} (Lima)</small>
    </div>}
    {!connection && !connectionError && <p role="status">Comprobando conexión…</p>}
    {error && <p role="alert">{error}</p>}
    {connection?.ready && !connectionError && <div className={`${styles.inbox} ${selected ? styles.showDetail : ""}`}>
      <aside className={styles.listPane}>
        <div className={styles.listControls}><label>Estado <select value={filter} onChange={event => {
          setFilter(event.target.value); setPage(1); setSelectedId("");
        }}><option value="all">Todos</option><option value="pending">Pendientes</option><option value="resolved">Atendidos</option></select></label></div>
        <div className={styles.commentList}>
          {list?.data.map(thread => <button type="button" key={thread.id} className={styles.commentItem}
            aria-current={thread.id === selectedId} onClick={() => setSelectedId(thread.id)}>
            <span className={styles.commentSummary}><strong>{thread.name}</strong><span className={styles.excerpt}>{thread.preview}</span></span>
          </button>)}
          {list?.data.length === 0 && <p>No hay comentarios en este filtro.</p>}
        </div>
        <div className={styles.listFooter}>
          <button type="button" disabled={page === 1} onClick={() => { setPage(page - 1); setSelectedId(""); }}>Anterior</button>
          <button type="button" disabled={!list?.nextPage} onClick={() => { setPage(page + 1); setSelectedId(""); }}>Siguiente</button>
        </div>
      </aside>
      {selected ? <LiveThread key={selected.id} thread={selected} revision={revision}
        back={() => setSelectedId("")} refresh={refresh} /> : <p className={styles.empty}>Selecciona un comentario.</p>}
    </div>}
  </section>;
}

function LiveThread({ thread, revision, back, refresh }: {
  thread: FacebookCommentThread; revision: number; back: () => void; refresh: () => void;
}) {
  const [messages, setMessages] = useState<Thread>();
  const [post, setPost] = useState<FacebookCommentPost>();
  const [target, setTarget] = useState("");
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const query = "?conversationId=" + encodeURIComponent(thread.id);
  useEffect(() => {
    const controller = new AbortController();
    void api<Thread>(query, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setMessages(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    void api<FacebookCommentPost>(query + "&action=post", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setPost(value); }).catch(() => {});
    return () => controller.abort();
  }, [query, revision]);

  async function change(body: Record<string, unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError(""); setStatus("");
    try {
      await api("", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, conversationId: thread.id, requestId: crypto.randomUUID() }) });
      if (body.action === "reply") {
        setText(""); setTarget(""); setStatus("Respuesta enviada para publicación. Actualiza el hilo para comprobar su estado.");
      }
      refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Actualiza el hilo antes de reintentar.");
    } finally { lock.current = false; setBusy(false); }
  }
  return <>
    <section className={styles.threadPane}>
      <div className={styles.threadHeader}>
        <button type="button" onClick={back} className={styles.mobileBack}>Volver</button>
        <strong>{thread.name}</strong>
        <button type="button" className={styles.resolveButton} disabled={busy}
          onClick={() => void change({ action: "resolve", resolved: !thread.archivedAt })}>
          {thread.archivedAt ? "Volver a pendientes" : "Marcar atendido"}
        </button>
      </div>
      <div className={styles.threadScroll}>
        {messages?.nextCursor && <button type="button" onClick={async () => {
          try {
            const older = await api<Thread>(query + "&cursor=" + encodeURIComponent(messages.nextCursor!));
            setMessages(current => current && { ...older, data: [...current.data, ...older.data.filter(row => !current.data.some(item => item.id === row.id))] });
          } catch { setError("No se pudieron cargar los comentarios anteriores."); }
        }}>Ver anteriores</button>}
        {messages?.data.slice().reverse().filter(message => !message.deletedAt).map(message => <article key={message.id}
          className={message.messageType === "incoming" ? styles.incoming : styles.outgoing}>
          <div className={styles.bubble}><p>{message.text}</p>
            {message.sendError && <small role="alert">{message.sendError}</small>}
            {message.messageType === "incoming" && <button type="button" aria-pressed={target === message.id} onClick={() => setTarget(message.id)}>Responder a este comentario</button>}
          </div>
        </article>)}
      </div>
      <form className={styles.composerArea} onSubmit={event => {
        event.preventDefault(); if (target && text.trim()) void change({ action: "reply", messageId: target, text });
      }}>
        <label className={styles.composer}>Respuesta pública
          <textarea maxLength={1000} disabled={!target || busy} value={text} onChange={event => setText(event.target.value)} />
        </label>
        <button className={styles.sendButton} type="submit" disabled={busy || !target || !text.trim()}>Publicar respuesta</button>
        {status && <p role="status">{status}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
    <aside className={styles.contextPane}>
      <h2>Publicación original</h2>
      {post && <p>{post.text}</p>}
      {post?.url?.startsWith("https://") && <a href={post.url} target="_blank" rel="noreferrer">Abrir en Facebook</a>}
    </aside>
  </>;
}
