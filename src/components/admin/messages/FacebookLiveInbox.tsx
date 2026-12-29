"use client";
import { useEffect, useRef, useState } from "react";
import {
  Search,
  SlidersHorizontal,
  Check,
  ChevronRight,
  ChevronDown,
  X,
  Globe2,
  Send,
  CheckCheck,
  Sparkles,
  RotateCcw,
  ArrowLeft,
  Maximize2,
  Zap,
  Image as Pic,
  MessagesSquare,
  RefreshCw,
  LockKeyhole,
  ExternalLink,
} from "lucide-react";
import type {
  FacebookCommentMessage as Message,
  FacebookCommentPost as Post,
  FacebookCommentThread as Row,
  FacebookCommentsStatus,
} from "@/lib/facebook-comments";
import { createInboxDraftStore } from "@/lib/inbox-drafts";
import { facebookQuickReplies, facebookSuggestion } from "@/lib/facebook-suggestion";
import "./facebook-live.css";

const tabs = ["all", "pending", "resolved"] as const;
type Filter = (typeof tabs)[number];
type Counts = Record<Filter, number>;
type List = { data: Row[]; counts: Counts; nextPage: number | null };
type Thread = { data: Message[]; nextCursor: string | null; thread?: Pick<Row,"id"|"botEnabled"> };
type Drafts = ReturnType<typeof createInboxDraftStore>;
type Modal = "status" | "filter" | "post" | "review" | "simulate" | "";
const endpoint = "/api/admin/facebook-comments";
const date = new Intl.DateTimeFormat("es-PE", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Lima",
});
function when(value?: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : "";
}
function errorText(e: unknown) {
  return e instanceof Error ? e.message : "No se pudo completar la consulta.";
}
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(endpoint + url, { cache: "no-store", ...init });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json) throw Error(json?.error || "No se pudo consultar Facebook. Actualiza la bandeja.");
  return json;
}
function useQuery<T>(path: string, revision: number) {
  const [result, set] = useState<{ path: string; revision: number; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) set({ path, revision, data });
      })
      .catch((e) => {
        if (!controller.signal.aborted) set({ path, revision, error: errorText(e) });
      });
    return () => controller.abort();
  }, [path, revision]);
  const current = result?.path === path ? result : undefined;
  return { data: current?.data, error: current?.error, loading: !!path && current?.revision !== revision };
}
function Avatar({ row }: { row: Row }) {
  return (
    <span
      className={"avatar " + ["peach", "blue", "purple", "green", "rose"][Number(row.id.slice(-2)) % 5]}
      aria-hidden
    >
      {row.name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((n) => n[0])
        .join("")
        .toUpperCase() || "FB"}
    </span>
  );
}
function Fb() {
  return (
    <span className="fb" aria-hidden>
      f
    </span>
  );
}
function Dialog({
  title,
  close,
  children,
  locked = false,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) close();
      }}
    >
      <article>
        <button disabled={locked} className="close square" aria-label="Cerrar" onClick={close}>
          <X />
        </button>
        <h2>{title}</h2>
        {children}
      </article>
    </dialog>
  );
}
function Picture({ post }: { post?: Post }) {
  if (!post?.imageUrl?.startsWith("https://")) return null;
  // Facebook CDN URLs expire and must not be persisted by the image optimizer.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="art"
      src={post.imageUrl}
      alt="Imagen de la publicación"
      referrerPolicy="no-referrer"
      onError={(e) => {
        e.currentTarget.hidden = true;
      }}
    />
  );
}
const labels: Record<string, string> = {
  pages_read_user_content: "Leer directamente desde Facebook",
  pages_manage_engagement: "Responder como página",
  pages_read_engagement: "Consultar publicaciones",
  pages_manage_metadata: "Recibir eventos",
  pages_show_list: "Vincular página",
};
function Connection({ status, error }: { status?: FacebookCommentsStatus; error?: string }) {
  if (error) return <p role="alert">{error}</p>;
  if (!status) return <p role="status">Comprobando conexión…</p>;
  return (
    <>
      <p>
        {status.pageName} · {status.ready ? "Conexión lista" : "Respuestas públicas bloqueadas"}
      </p>
      {!status.tokenValid && <p>Renueva la autorización de la página.</p>}
      {!!status.missingPermissions.length && (
        <>
          <b>Permisos pendientes en Meta</b>
          <ul>
            {status.missingPermissions.map((key) => (
              <li key={key}>
                {labels[key] || key} <code>{key}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      <p>
        Eventos en la app {status.appFeedSubscribed ? "activos" : "pendientes"} · Eventos en la página{" "}
        {status.pageFeedSubscribed ? "activos" : "pendientes"}
      </p>
      {!status.ready && (
        <>
          <p>
            Se muestran los comentarios ya recibidos por ChatbotX. Revisa los permisos de la app y vuelve a vincular la
            misma página en Messenger.
          </p>
          {status.reconnectUrl?.startsWith("https://chatbot.tiendavirtualsuper.com/") && (
            <a href={status.reconnectUrl} target="_blank" rel="noreferrer">
              Reconectar página
            </a>
          )}
          {/^[0-9]+$/.test(status.appId) && (
            <p>
              <a href={`https://developers.facebook.com/apps/${status.appId}/`} target="_blank" rel="noreferrer">
                Revisar app en Meta
              </a>
            </p>
          )}
        </>
      )}
      <small>Comprobado el {when(status.checkedAt)} · Lima</small>
    </>
  );
}
type Automation = { enabled: boolean; revision: number; running: boolean; error: boolean };
function AstraControl({ ready, revision }: { ready: boolean; revision: number }) {
  const [state, setState] = useState<Automation>();
  const [failure, fail] = useState("");
  const [busy, lock] = useState(false);
  const [confirmRevision, confirm] = useState<number>();
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    async function read() {
      try {
        const next = await api<Automation>("?action=automation", { signal: controller.signal });
        if (!controller.signal.aborted) setState(next);
      } catch {
        if (!controller.signal.aborted) setState(undefined);
      }
    }
    void read();
    const poll = setInterval(() => void read(), 15000);
    return () => { clearInterval(poll); controller.abort(); };
  }, [busy, revision]);
  async function change(enabled: boolean, expected: number) {
    if (busy) return;
    lock(true);
    fail("");
    try {
      setState(await api<Automation>("", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pageAutomation", enabled, revision: expected }),
      }));
    } catch (e) { fail(errorText(e)); }
    finally { confirm(undefined); lock(false); }
  }
  const enabled = !!state?.enabled;
  const canEnable = !!state?.running && ready;
  return (
    <div className="astra-control">
      <button type="button" role="switch" aria-label="Respuestas automáticas de Astra en todos los comentarios públicos de Facebook"
        aria-checked={enabled} disabled={busy || !state || (!enabled && !canEnable)}
        onClick={() => state && (enabled ? void change(false, state.revision) : confirm(state.revision))}>
        <Sparkles size={16} /> {!state ? "IA de comentarios" : enabled ? "Desactivar IA" : "Activar IA"}
        <b>{busy ? "Guardando…" : !state ? "Sin verificar" : enabled ? "Activa" : "Apagada"}</b>
        <span aria-hidden="true" />
      </button>
      <small className="fb-scope">Todos los comentarios públicos de la página. No afecta a Messenger.</small>
      {failure && <small role="alert">{failure}</small>}
      {state && !state.running && <small role="status">Proceso de Astra sin conexión.</small>}
      {state?.error && <small role="status">Hay consultas sin procesar. Revisa la bandeja.</small>}
      {confirmRevision !== undefined && (
        <Dialog title="¿Activar Astra en Facebook?" locked={busy} close={() => confirm(undefined)}>
          <p>Astra publicará respuestas visibles para todos en los comentarios nuevos de la página. Los casos dudosos quedarán para revisión manual.</p>
          <p>Podrás apagarla en cualquier momento. Las respuestas que ya estén en la cola de Facebook podrían publicarse.</p>
          <footer>
            <button disabled={busy} onClick={() => confirm(undefined)}>Cancelar</button>
            <button className="primary" disabled={busy || !canEnable || confirmRevision !== state?.revision}
              onClick={() => void change(true, confirmRevision)}>Activar respuestas</button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}

function Simulation({ row, close }: { row: Row; close: () => void }) {
  const { data, loading, error } = useQuery<{ reply: string; reason: string }>(
    "?action=preview&conversationId=" + encodeURIComponent(row.id), 0,
  );
  return (
    <Dialog title="Simulación de Astra" close={close}>
      <p>Esta prueba usa el último comentario del hilo, aunque sea anterior a la activación. No publica nada.</p>
      {loading && <p role="status">Consultando la publicación y el catálogo…</p>}
      {error && <p role="alert">{error}</p>}
      {data && (data.reply ? <blockquote>{data.reply}</blockquote> : <p>Sin respuesta automática. {data.reason}</p>)}
    </Dialog>
  );
}

export function FacebookLiveInbox({ scope }: { scope: string }) {
  const [revision, refresh] = useState(0),
    [query, search] = useState(""),
    [term, apply] = useState(""),
    [postId, filterPost] = useState(""),
    [status, tab] = useState<Filter>("all"),
    [page, paginate] = useState(1);
  const [selected, select] = useState(""),
    [mobile, detail] = useState(false),
    [modal, show] = useState<Modal>(""),
    [notice, notify] = useState("");
  const [drafts] = useState(() => {
    let storage: Storage | undefined;
    try {
      if (scope !== "anonymous" && typeof window !== "undefined") storage = window.sessionStorage;
    } catch {}
    return createInboxDraftStore(scope + ":facebook", storage);
  });
  useEffect(() => {
    window.addEventListener("super:inbox-logout", drafts.clear);
    return () => window.removeEventListener("super:inbox-logout", drafts.clear);
  }, [drafts]);
  useEffect(() => {
    const timer = setTimeout(() => {
      apply(query.trim());
      paginate(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const connection = useQuery<FacebookCommentsStatus>("?action=status", revision);
  const list = useQuery<List>(
    "?" + new URLSearchParams({ page: String(page), status, postId, search: term }),
    revision,
  );
  const rows = list.data?.data ?? [],
    row = rows.find((x) => x.id === selected) ?? (!mobile ? rows[0] : undefined);
  const ready = !!connection.data?.ready && !connection.loading;
  function reset() {
    select("");
    detail(false);
    show("");
    paginate(1);
  }
  function byPost(id: string, s: Filter = "all") {
    reset();
    filterPost(id);
    tab(s);
    search("");
    apply("");
  }
  function update() {
    refresh((x) => x + 1);
  }
  return (
    <div className="messages-inbox-page fb-live">
      <div className={mobile && row ? "app detail" : "app"}>
        <header>
          <h1>
            <Fb /> Comentarios de Facebook
          </h1>
          <button className={"connection " + (ready ? "ok" : "")} onClick={() => show("status")}>
            {!ready && <LockKeyhole />}
            {connection.loading ? "Verificando…" : ready ? "Conectado" : "Sin publicación"}
          </button>
          <button
            className="square"
            onClick={update}
            disabled={connection.loading || list.loading}
            aria-label="Actualizar conexión y comentarios"
          >
            <RefreshCw />
          </button>
        </header>
        <main>
          <aside className="inbox">
            <div className="tools">
              <div className="line">
                <h2>Comentarios</h2>
                <button
                  className={"square " + (postId ? "active" : "")}
                  aria-label="Filtrar por publicación"
                  onClick={() => show("filter")}
                >
                  <SlidersHorizontal />
                </button>
              </div>
              <AstraControl ready={ready} revision={revision} />
              <label>
                <Search />
                <input
                  value={query}
                  type="search"
                  maxLength={100}
                  placeholder="Buscar nombre, texto o ID del post"
                  aria-label="Buscar comentarios"
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              {postId && (
                <button className="tag" onClick={() => byPost("")}>
                  Publicación · {postId.slice(-9)}
                  <X />
                </button>
              )}
              <div className="tabs">
                {tabs.map((s, i) => (
                  <button
                    key={s}
                    aria-pressed={status === s}
                    onClick={() => {
                      reset();
                      tab(s);
                    }}
                  >
                    {["Todos", "Pendientes", "Atendidos"][i]}
                    {list.data?.counts && <span>{list.data.counts[s]}</span>}
                  </button>
                ))}
              </div>
            </div>
            <div className="rows" key={JSON.stringify([page, term, postId, status])} aria-busy={list.loading}>
              {list.error && (
                <div className="empty" role="alert">
                  {list.error}
                  <button onClick={update}>Reintentar</button>
                </div>
              )}
              {list.loading && !list.data && (
                <div className="empty" role="status">
                  Cargando comentarios…
                </div>
              )}
              {rows.map((x) => (
                <button
                  key={x.id}
                  aria-current={row === x}
                  onClick={() => {
                    select(x.id);
                    detail(true);
                  }}
                >
                  <Avatar row={x} />
                  <div className="summary">
                    <div className="line">
                      <b>{x.name}</b>
                      <time>{when(x.lastActivityAt)}</time>
                    </div>
                    <div className="snippet">{x.preview || "Comentario sin texto"}</div>
                    <small>
                      <Pic size={15} />
                      Publicación · {x.postId.slice(-9)}
                      {x.archivedAt ? (
                        <CheckCheck size={16} className="done" aria-label="Atendido" />
                      ) : (
                        <i aria-label="Pendiente" />
                      )}
                    </small>
                  </div>
                </button>
              ))}
              {list.data && !rows.length && (
                <div className="empty">
                  No hay comentarios en esta vista.<button onClick={() => byPost("")}>Ver todos</button>
                </div>
              )}
            </div>
            {(page > 1 || list.data?.nextPage) && (
              <div className="pager">
                <button
                  aria-label="Anterior"
                  disabled={page === 1 || list.loading}
                  onClick={() => {
                    select("");
                    paginate(page - 1);
                  }}
                >
                  <ChevronRight style={{ transform: "rotate(180deg)" }} />
                </button>
                Página {page}
                <button
                  aria-label="Siguiente"
                  disabled={!list.data?.nextPage || list.loading}
                  onClick={() => {
                    select("");
                    paginate(page + 1);
                  }}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </aside>
          {row ? (
            <Conversation
              key={row.id}
              {...{ row, revision, drafts, ready, byPost, notify, update }}
              pageName={connection.data?.pageName}
              back={() => detail(false)}
              permissions={() => show("status")}
              afterResolve={() => {
                if (status !== "all") {
                  detail(false);
                  select("");
                }
                update();
              }}
            />
          ) : (
            <div className="empty blank">
              {list.error ? "Bandeja no disponible" : list.loading ? "Consultando…" : "Selecciona un comentario"}
            </div>
          )}
        </main>
        {modal === "status" && (
          <Dialog title="Conexión con Facebook" close={() => show("")}>
            <Connection status={connection.data} error={connection.error} />
            <button
              className="primary"
              onClick={() => {
                update();
                show("");
              }}
            >
              Actualizar conexión
            </button>
          </Dialog>
        )}
        {modal === "filter" && (
          <Dialog title="Filtrar por publicación" close={() => show("")}>
            <p>Publicaciones de esta página de resultados</p>
            <button className="option" onClick={() => byPost("")}>
              Todas las publicaciones
            </button>
            {[...new Set(rows.map((x) => x.postId))].map((id) => (
              <button key={id} className="option" onClick={() => byPost(id)}>
                <Pic />
                Publicación · {id.slice(-12)}
                {postId === id && <Check />}
              </button>
            ))}
          </Dialog>
        )}
        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
type ConversationProps = {
  row: Row;
  revision: number;
  drafts: Drafts;
  ready: boolean;
  pageName?: string;
  byPost: (id: string, s?: Filter) => void;
  notify: (text: string) => void;
  update: () => void;
  back: () => void;
  permissions: () => void;
  afterResolve: () => void;
};
function Conversation({
  row,
  revision,
  drafts,
  ready,
  pageName,
  byPost,
  notify,
  update,
  back,
  permissions,
  afterResolve,
}: ConversationProps) {
  const path = "?conversationId=" + encodeURIComponent(row.id);
  const thread = useQuery<Thread>(path, revision),
    context = useQuery<Post>(path + "&action=post", revision);
  const post = context.data;
  const [older, append] = useState<Thread>(),
    [loading, load] = useState(false),
    [target, choose] = useState(""),
    [modal, show] = useState<Modal>(""),
    [busy, lock] = useState(false),
    [menu, open] = useState(false),
    [dismissed, dismiss] = useState(""),
    [failure, fail] = useState("");
  const [review, setReview] = useState<{ messageId: string; text: string; original: string; requestId: string }>();
  const [queued, mark] = useState(""),
    [edited, edit] = useState<{ key: string; value: string }>();
  const submitting = useRef(false),
    feed = useRef<HTMLDivElement>(null),
    editor = useRef<HTMLTextAreaElement>(null);
  const messages = Array.from(
    new Map([...(thread.data?.data || []), ...(older?.data || [])].map((m) => [m.id, m])).values(),
  )
    .filter((m) => !m.deletedAt)
    .reverse();
  const canTarget = (m: Message) => m.messageType === "incoming" && !!m.sourceId;
  const current = target ? messages.find((m) => m.id === target && canTarget(m)) : messages.findLast(canTarget);
  const cursor = older ? older.nextCursor : thread.data?.nextCursor;
  const key = row.id + ":" + (current?.id || "");
  const text = edited?.key === key ? edited.value : drafts.get(key).text;
  const bot = thread.data?.thread?.id === row.id ? thread.data.thread.botEnabled : undefined;
  const known = typeof bot === "boolean" && !thread.loading;
  const tip =
    known && bot && current && !text && !row.archivedAt && dismissed !== key && queued !== key
      ? facebookSuggestion(current.text || "")
      : "";
  const counts = useQuery<List>("?postId=" + encodeURIComponent(row.postId), revision).data?.counts;
  const allowed = ready && !thread.loading && !thread.error && !!current;
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [thread.data]);
  function write(value: string) {
    drafts.set(key, { text: value, attachment: null });
    edit({ key, value });
    open(false);
  }
  function insert(value: string) {
    write(text ? text + " " + value : value);
    editor.current?.focus();
  }
  async function previous() {
    if (!cursor || loading) return;
    load(true);
    try {
      const result = await api<Thread>(path + "&cursor=" + encodeURIComponent(cursor));
      append({ data: [...(older?.data || []), ...result.data], nextCursor: result.nextCursor });
    } catch (e) {
      notify(errorText(e));
    } finally {
      load(false);
    }
  }
  function prepare() {
    if (!allowed || !current || !text.trim()) return;
    const original = current.text || "";
    if (review?.messageId !== current.id || review.text !== text.trim() || review.original !== original)
      setReview({ original, messageId: current.id, text: text.trim(), requestId: crypto.randomUUID() });
    fail("");
    open(false);
    show("review");
  }
  const valid =
    review &&
    allowed &&
    review.messageId === current?.id &&
    review.original === (current.text || "") &&
    review.text === text.trim();
  async function toggleBot() {
    if (submitting.current || !known) return;
    if (!bot && !window.confirm("¿Habilitar este hilo para nuevos comentarios? Solo se publicarán respuestas si Astra automática está activa.")) return;
    submitting.current = true;
    lock(true);
    try {
      const result = await api<{botEnabled:boolean}>("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "automation", conversationId: row.id, enabled: !bot, requestId: crypto.randomUUID() }),
      });
      if (result.botEnabled !== !bot) throw Error("No se pudo confirmar el estado de la IA.");
      notify(bot ? "IA desactivada en este hilo. Puedes responder manualmente." : "Hilo habilitado. Para publicar también debes activar Astra automática.");
    } catch (e) {
      notify(errorText(e));
    } finally {
      submitting.current = false;
      lock(false);
      update();
    }
  }
  async function submit(reply: boolean) {
    if (submitting.current || (reply && !valid)) return;
    submitting.current = true;
    lock(true);
    fail("");
    try {
      const body = reply
        ? { action: "reply", messageId: review!.messageId, requestId: review!.requestId, text: review!.text }
        : { action: "resolve", resolved: !row.archivedAt, requestId: crypto.randomUUID() };
      const result = await api<{ message?: Message; archivedAt?: string | null }>("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, conversationId: row.id }),
      });
      if (reply) {
        if (!result.message?.id || result.message.sendError)
          throw Error(result.message?.sendError || "Revisa el hilo antes de volver a enviar.");
        write("");
        mark(key);
        show("");
        setReview(undefined);
        notify("En cola para publicar. Actualiza el hilo para comprobar el resultado.");
        update();
      } else {
        if (!!result.archivedAt === !!row.archivedAt) throw Error("El estado no cambió. Actualiza la bandeja.");
        notify(row.archivedAt ? "Volvió a pendientes" : "Marcado como atendido");
        afterResolve();
      }
    } catch (e) {
      if (reply) fail(errorText(e));
      else notify(errorText(e));
    } finally {
      submitting.current = false;
      lock(false);
    }
  }
  function publication() {
    return (
      <>
        <div className="account">
          <span className="super">S</span>
          <div>
            <b>{pageName || "Página de Facebook"}</b>
            <small>
              {when(post?.createdAt)} <Globe2 size={13} />
            </small>
          </div>
          <Fb />
        </div>
        {context.loading && !post && <p>Cargando publicación…</p>}
        {context.error && <p role="status">No se pudo abrir la publicación original. {context.error}</p>}
        <p className="copy">{post?.text || "Publicación · " + row.postId.slice(-12)}</p>
        <Picture post={post} />
        {post?.url?.startsWith("https://") && (
          <a className="external" href={post.url} target="_blank" rel="noreferrer">
            Abrir en Facebook <ExternalLink size={15} />
          </a>
        )}
        <button className="related" onClick={() => byPost(row.postId)}>
          <MessagesSquare />
          Ver comentarios {counts && <b>{counts.all}</b>}
          <ChevronRight />
        </button>
        {counts && (
          <div className="stats">
            <h3>En esta publicación</h3>
            {(["pending", "resolved"] as const).map((s, i) => (
              <button key={s} onClick={() => byPost(row.postId, s)}>
                <i className={i ? "green" : ""} />
                {i ? "Atendidos" : "Pendientes"}
                <b>{counts[s]}</b>
              </button>
            ))}
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <section className="chat">
        <div className="person">
          <button className="square back" aria-label="Volver" onClick={back}>
            <ArrowLeft />
          </button>
          <Avatar row={row} />
          <div className="who">
            <h2>{row.name}</h2>
            <small>
              <i className={row.archivedAt ? "green" : ""} />
              {row.archivedAt ? "Atendido" : "Pendiente"}
            </small>
          </div>
          <button className="square simulate" title="Simular respuesta de Astra" aria-label="Simular respuesta de Astra"
            disabled={busy || !current} onClick={() => show("simulate")}><Sparkles size={19} /></button>
          <button type="button" className="fb-automation" disabled={busy || !known}
            title="Respuestas automáticas solo en este hilo de Facebook" onClick={() => void toggleBot()}>
            {!known ? (thread.loading ? "IA…" : "IA sin datos") : bot ? "Pausar en hilo" : "Habilitar hilo"}
          </button>
          <button disabled={busy} aria-label={row.archivedAt ? "Reabrir hilo" : "Marcar como atendido"} onClick={() => void submit(false)} className="resolve">
            {row.archivedAt ? (
              <>
                <RotateCcw />
                Reabrir
              </>
            ) : (
              <>
                <Check />
                <span>Marcar como atendido</span>
                <span className="short">Resolver</span>
              </>
            )}
          </button>
        </div>
        <button className="context" onClick={() => show("post")}>
          <Picture post={post} />
          <span>
            <small>Comentó en</small>
            <b>{post?.text || "Publicación · " + row.postId.slice(-12)}</b>
          </span>
          <ChevronRight />
        </button>
        <div className="feed" ref={feed}>
          {cursor && (
            <button className="previous" onClick={previous} disabled={loading}>
              {loading ? "Cargando…" : "Ver anteriores"}
            </button>
          )}
          {thread.loading && <p role="status">Cargando comentarios…</p>}
          {thread.error && <p role="alert">{thread.error}</p>}
          {thread.data && !messages.length && <p>No hay comentarios visibles en esta página.</p>}
          {messages.map((m) => (
            <div key={m.id} className={"turn " + (m.messageType === "incoming" ? "in" : "out")}>
              <div className="bubble">{m.text || "Comentario sin texto"}</div>
              <div className="meta">
                {m.messageType === "incoming" ? row.name : pageName} · {when(m.createdAt)}
                {canTarget(m) && (
                  <button
                    disabled={busy}
                    aria-pressed={current?.id === m.id}
                    onClick={() => {
                      choose(m.id);
                      open(false);
                      editor.current?.focus();
                    }}
                  >
                    {current?.id === m.id ? "Seleccionado" : "Responder"}
                  </button>
                )}
                {m.sendError ? <span role="alert">{m.sendError}</span> : m.receipt && <CheckCheck size={16} />}
              </div>
            </div>
          ))}
        </div>
        <div className="bottom">
          {tip && (
            <div className="tip">
              <div className="line">
                <b>
                  <Sparkles /> Sugerencia de Astra
                </b>
                <button className="square" aria-label="Descartar sugerencia" onClick={() => dismiss(key)}>
                  <X />
                </button>
              </div>
              <p>{tip}</p>
              <button className="use" onClick={() => insert(tip)}>
                Usar y editar <ChevronRight size={15} />
              </button>
            </div>
          )}
          {!ready && (
            <button className="blocked" onClick={permissions}>
              <LockKeyhole />
              Publicación bloqueada · Ver conexión
            </button>
          )}
          {current && (
            <div className="compose">
              <div className="reply">
                <Globe2 size={15} /> Respuesta pública a {row.name} <span>· {when(current.createdAt)}</span>
              </div>
              <textarea
                ref={editor}
                aria-label="Respuesta pública"
                value={text}
                maxLength={1000}
                disabled={busy}
                onChange={(e) => write(e.target.value)}
                placeholder={ready ? "Escribe una respuesta…" : "Escribe un borrador…"}
              />
              <div className="actions">
                <button className="fast" disabled={busy} aria-expanded={menu} onClick={() => open(!menu)}>
                  <Zap /> Respuestas rápidas <ChevronDown size={15} />
                </button>
                {menu && (
                  <div className="menu">
                    {Object.entries(facebookQuickReplies).map(([k, v]) => (
                      <button key={k} disabled={text.length + v.length + 1 > 1000} onClick={() => insert(v)}>
                        {k}
                      </button>
                    ))}
                  </div>
                )}
                <small>{text.length}/1000</small>
                <button className="primary" disabled={!allowed || !text.trim() || busy} onClick={prepare}>
                  Revisar <Send size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
      <aside className="post">
        <div className="line title">
          <b>Publicación original</b>
          <button className="square" aria-label="Ampliar publicación" onClick={() => show("post")}>
            <Maximize2 />
          </button>
        </div>
        {publication()}
      </aside>
      {modal === "post" && (
        <Dialog title="Publicación original" close={() => show("")}>
          {publication()}
        </Dialog>
      )}
      {modal === "simulate" && <Simulation row={row} close={() => show("")} />}
      {modal === "review" && review && (
        <Dialog title="Revisar respuesta pública" locked={busy} close={() => show("")}>
          <p>
            <b>{row.name}</b> · {when(current?.createdAt)}
          </p>
          <blockquote>{review.original || "Comentario sin texto"}</blockquote>
          <b>{pageName}</b>
          <p className="review">{review.text}</p>
          <small>Se publicará en Facebook y se desactivará el bot de este hilo.</small>
          {failure && <p role="alert">{failure}</p>}
          <footer>
            <button disabled={busy} onClick={() => show("")}>
              Editar
            </button>
            <button className="primary" disabled={!valid || busy} onClick={() => void submit(true)}>
              {busy ? "Enviando…" : "Publicar respuesta"}
            </button>
          </footer>
        </Dialog>
      )}
    </>
  );
}
