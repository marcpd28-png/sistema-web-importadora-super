"use client";

import Link from "next/link";
import { FileText, MessageCircleMore, Inbox, RefreshCw, Search, ShoppingBag, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatReplyWait } from "@/lib/inbox-wait";
import {
  mergeMobileChatPages, mobileChannels, type MobileChannel, type MobileChannelPage,
  type MobileInboxOrder, type MobileInboxView, type MobileResponsibility,
} from "@/lib/mobile-inbox";
import { AdvisorTools } from "./AdvisorTools";
import { AdvisorBadge } from "./AdvisorBadge";
import { useReplyClock } from "./ReplyWait";
import { CustomerPresence, OnlineFilter } from "./CustomerPresence";

const channelKeys = Object.keys(mobileChannels) as MobileChannel[];
const views = [
  ["pending", "Por responder"], ["withoutHuman", "Sin atención humana"],
  ["mine", "Mis chats"], ["all", "Todos"],
] as const;

type ChannelState = { page?: MobileChannelPage; error?: string; depth: number };
type ChannelResults = Partial<Record<MobileChannel, ChannelState>>;

async function fetchChannel(channel: MobileChannel, view: MobileInboxView,
  responsibility: MobileResponsibility, order: MobileInboxOrder, q: string, page: number, signal: AbortSignal): Promise<MobileChannelPage> {
  const params = new URLSearchParams({ channel, view, responsibility, order, q, page: String(page) });
  const timeout = new AbortController();
  const stop = () => timeout.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = window.setTimeout(stop, 20000);
  try {
    const response = await fetch("/api/mensajes/bandeja-movil?" + params, {
      cache: "no-store", signal: timeout.signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw Object.assign(new Error("Tu sesión venció. Vuelve a iniciar sesión."), { status: 403 });
    }
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      throw new Error(failure?.error ?? "No se pudo actualizar el canal.");
    }
    return await response.json();
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

function appendPage(previous: MobileChannelPage, incoming: MobileChannelPage): MobileChannelPage {
  const rows = new Map(previous.rows.map(row => [row.id, row]));
  incoming.rows.forEach(row => rows.set(row.id, row));
  return { rows: [...rows.values()], next: incoming.next, pendingCount: previous.pendingCount };
}

export function MobileInbox({ active, base, onOpen }: {
  active: boolean;
  base: "/admin/mensajes" | "/asesor/mensajes";
  onOpen: (href: string) => void;
}) {
  const [view, setView] = useState<MobileInboxView>("pending");
  const [channel, setChannel] = useState<MobileChannel | "">("");
  const [responsibility, setResponsibility] = useState<MobileResponsibility>("all");
  const [order, setOrder] = useState<MobileInboxOrder>("wait");
  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const [result, setResult] = useState<ChannelResults>({});
  const [busy, setBusy] = useState(false);
  const filters = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
   const lastOpened = useRef<{ key: string; scroll: number } | null>(null);
  const load = useRef<(more?: boolean) => Promise<void>>(async () => {});
  const hadActivity = useRef(false);
  const now = useReplyClock();
  const online = view === "online";
  const channels = useMemo<MobileChannel[]>(() => online ? ["web"] : channel ? [channel] : channelKeys, [channel, online]);

  useEffect(() => {
    const id = window.setTimeout(() => setKeyword(search.trim()), 300);
    return () => window.clearTimeout(id);
  }, [search]);

  useEffect(() => {
    const abort = new AbortController();
    let latest: ChannelResults = {};
    let inFlight = false;
    let reloadAfter = false;
    let signedOut = false;
    const endSession = () => {
      signedOut = true;
      setResult(Object.fromEntries(channels.map(channel => [channel,
        { depth: 1, error: "Tu sesión venció. Vuelve a iniciar sesión." }])));
      setBusy(false);
    };
    window.addEventListener("super:inbox-logout", endSession);
    const read = async (more = false) => {
      if (inFlight || abort.signal.aborted || signedOut) return;
      inFlight = true;
      setBusy(true);
      await Promise.all(channels.map(async channel => {
        const previous = latest[channel];
        let next: ChannelState;
        try {
          if (more) {
            if (!previous?.page?.next || previous.error) return;
            const page = await fetchChannel(channel, view, responsibility, order, keyword, previous.page.next, abort.signal);
            next = { page: appendPage(previous.page, page), depth: previous.depth + 1 };
          } else {
            let page = await fetchChannel(channel, view, responsibility, order, keyword, 1, abort.signal);
            let depth = 1;
            while (!abort.signal.aborted && !signedOut && page.next && depth < (previous?.depth ?? 1)) {
              page = appendPage(page, await fetchChannel(channel, view, responsibility, order, keyword, page.next, abort.signal));
              depth++;
            }
            next = { page, depth };
          }
        } catch (error) {
          if ((error as { status?: number }).status === 403) {
            if (!abort.signal.aborted) window.dispatchEvent(new Event("super:inbox-logout"));
            return;
          }
          next = { ...previous, depth: previous?.depth ?? 1,
            error: error instanceof Error && error.name !== "AbortError" ? error.message : "El canal tardó en responder." };
        }
        if (!abort.signal.aborted && !signedOut) {
          latest = { ...latest, [channel]: next };
          setResult(latest);
        }
      }));
      if (abort.signal.aborted || signedOut) return;
      setBusy(false);
      inFlight = false;
      if (reloadAfter) { reloadAfter = false; void read(); }
    };
    load.current = more => {
      if (inFlight && !more) { reloadAfter = true; return Promise.resolve(); }
      return read(more);
    };
    const reset = window.setTimeout(() => {
      setResult({});
      setBusy(false);
      if (list.current) list.current.scrollTop = 0;
      if (!list.current?.closest("[hidden]")) void read();
    }, 0);
    return () => {
      abort.abort();
      window.clearTimeout(reset);
      window.removeEventListener("super:inbox-logout", endSession);
    };
  }, [channels, keyword, order, responsibility, view]);

  useEffect(() => {
    if (!active) return;
    // Keep the mounted list while a conversation is open, including its filters.
    const opening = lastOpened.current;
    const frame = requestAnimationFrame(() => {
      if (opening && list.current) {
        list.current.scrollTop = opening.scroll;
        list.current.querySelector<HTMLElement>('[data-inbox-row="' + CSS.escape(opening.key) + '"]')?.focus({ preventScroll: true });
        lastOpened.current = null;
      }
      if (hadActivity.current) void load.current();
      hadActivity.current = true;
    });
    const wake = () => { if (!document.hidden) void load.current(); };
    const clock = window.setInterval(() => {
      if (!document.hidden && (online || (list.current?.scrollTop ?? 0) < 20)) void load.current();
    }, online ? 5000 : 45000);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(clock);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [active, online]);

  const sources = channels.map(key => result[key]);
  const rows = mergeMobileChatPages(sources.flatMap(source => {
    if (!source?.page) return [];
    return [source.error ? { ...source.page, next: null } : source.page];
  }), view, order);
  const failed = channels.filter(key => result[key]?.error);
  const initialized = sources.every(Boolean);
  const available = sources.some(source => source?.page);
  const total = sources.reduce((sum, source) => sum + (source?.page?.pendingCount ?? 0), 0);
  const hasMore = sources.some(source => !source?.error && source?.page?.next);
  const admin = base === "/admin/mensajes";
  const destination = admin ? "/admin/orders" : "/asesor/cotizaciones";

  return (
    <section className="mobile-inbox" aria-label="Bandeja de mensajes">
      <header className="mobile-inbox-controls">
        <h1 className="sr-only">Mensajes</h1>
        <div className="mobile-inbox-search-row">
          <label className="mobile-inbox-search">
            <Search size={19} aria-hidden="true" />
            <input aria-label="Buscar cliente" type="search" value={search}
              placeholder="Buscar cliente o código" maxLength={100} onChange={event => setSearch(event.target.value)} />
          </label>
          {admin && <Link href="/admin/mensajes/facebook-comentarios" className="mobile-inbox-icon" aria-label="Comentarios de Facebook" title="Comentarios de Facebook"><MessageCircleMore size={21}/></Link>}
          <button className="mobile-inbox-icon mobile-inbox-filter" type="button" aria-label="Filtros"
            aria-haspopup="dialog" data-active={Boolean(channel || responsibility !== "all" || order !== "wait")}
            onClick={() => {
              filters.current?.querySelector("form")?.reset();
              filters.current?.showModal();
            }}>
            <SlidersHorizontal size={19} aria-hidden="true" />
          </button>
        </div>
        <div className="mobile-inbox-tabs" role="group" aria-label="Vista de mensajes">
          {views.map(([key, label]) => <button key={key} type="button" aria-pressed={key === view}
            onClick={() => setView(key)}>
            {label}
            {key === "pending" && initialized && available && !failed.length && view !== "mine" && !online &&
              <span>{total.toLocaleString("es-PE")}</span>}
          </button>)}
        </div>
        {active && (!channel || channel === "web") &&
          <OnlineFilter mobile selected={online} onClick={() => setView(online ? "all" : "online")} />}
      </header>
      <div ref={list} className="mobile-inbox-list" aria-label="Conversaciones">
        <div className="mobile-inbox-list-head">
          <span>{online ? "Chat Web" : channel ? mobileChannels[channel] : "Todos los canales"}
            {view !== "mine" && responsibility !== "all" && <small>{responsibility === "mine" ? "Mis chats" : "Disponibles"}</small>}
          </span>
          <span>{view === "pending" && order === "wait" ? "Mayor espera primero" : "Actividad reciente"}</span>
          <button className="mobile-inbox-icon" type="button" disabled={busy} aria-label="Actualizar mensajes"
            onClick={() => void load.current()}>
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
        {failed.length > 0 && <p className="mobile-inbox-status" role="status">
          {failed.map(key => mobileChannels[key]).join(", ")} · {failed.length === 1 ? result[failed[0]]?.error : "No se pudieron actualizar."}
        </p>}
        {rows.map(row => {
          const key = row.channel + ":" + row.id;
          const href = base + "/" + row.channel + "?" + new URLSearchParams({ chat: row.id });
          const wait = row.pendingSince !== null && now ? formatReplyWait(row.pendingSince, now) : null;
          const initials = row.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
          return <Link key={key} href={href} prefetch={false} scroll={false} data-inbox-row={key}
            className="mobile-inbox-chat" onNavigate={() => {
              lastOpened.current = { key, scroll: list.current?.scrollTop ?? 0 };
              onOpen(href);
            }}>
            <span className="mobile-inbox-avatar" data-channel={row.channel} aria-hidden="true">{initials || "?"}</span>
            <span className="mobile-inbox-chat-copy">
              <strong>{row.name || mobileChannels[row.channel]}</strong>
              {row.channel === "web" && <CustomerPresence id={row.id} compact />}
              <span>{row.preview || "Conversación"}</span>
              <small>
                {row.phone || mobileChannels[row.channel]}
                {row.assignee ? <AdvisorBadge name={row.assignee} hue={row.assigneeHue} /> : " · Disponible"}
              </small>
            </span>
            {wait && <span className="mobile-inbox-wait" aria-label={"En espera " + wait}
              data-overdue={now - (row.pendingSince ?? now) >= 86400000 || undefined}>{wait}</span>}
          </Link>;
        })}
        {!rows.length && <p className="mobile-inbox-status" role="status">
          {!initialized || busy ? "Cargando conversaciones…" :
            !available ? "Actualiza la bandeja para volver a intentarlo." :
            online ? "No hay clientes en línea con estos filtros." :
            view === "pending" && !keyword ? "No hay conversaciones por responder." : "No hay conversaciones con estos filtros."}
        </p>}
        {hasMore && <button className="mobile-inbox-more" type="button" disabled={busy}
          onClick={() => void load.current(true)}>{busy ? "Cargando…" : "Ver más conversaciones"}</button>}
      </div>
      <nav className="mobile-inbox-dock" aria-label="Atención comercial">
        <span aria-current="page"><Inbox size={19} aria-hidden="true" /> Mensajes</span>
        <AdvisorTools admin={admin} reminderOnly />
        <Link href={destination}>{admin ? <ShoppingBag size={19} aria-hidden="true" /> : <FileText size={19} aria-hidden="true" />}
          {admin ? "Pedidos" : "Cotizaciones"}
        </Link>
      </nav>
      <dialog ref={filters} className="mobile-inbox-filter-dialog" aria-labelledby="mobile-inbox-filter-title">
        <form method="dialog" key={channel + ":" + responsibility + ":" + order} onSubmit={event => {
          event.preventDefault();
          filters.current?.close();
          if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "cancel") return;
          const data = new FormData(event.currentTarget);
          const next = data.get("channel");
          if (online && next && next !== "web") setView("all");
          setChannel(channelKeys.includes(next as MobileChannel) ? next as MobileChannel : "");
          const owner = data.get("responsibility");
          if (owner !== null) setResponsibility(owner === "mine" || owner === "unassigned" ? owner : "all");
          const sort = data.get("order");
          if (sort !== null) setOrder(sort === "activity" ? "activity" : "wait");
        }}>
          <div className="mobile-inbox-dialog-heading">
            <h2 id="mobile-inbox-filter-title">Filtros</h2>
            <button className="mobile-inbox-icon" type="submit" value="cancel" aria-label="Cerrar filtros">
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <label>Canal <select name="channel" defaultValue={channel}>
            <option value="">Todos los canales</option>
            {channelKeys.map(key => <option key={key} value={key}>{mobileChannels[key]}</option>)}
          </select></label>
          {view !== "mine" && <label>Responsable <select name="responsibility" defaultValue={responsibility}>
            <option value="all">Todos los autorizados</option>
            <option value="mine">Mis chats</option>
            <option value="unassigned">Disponibles</option>
          </select></label>}
          {view === "pending" && <label>Orden <select name="order" defaultValue={order}>
            <option value="wait">Mayor espera primero</option>
            <option value="activity">Actividad reciente</option>
          </select></label>}
          <button className="mobile-inbox-apply" type="submit">Aplicar filtros</button>
        </form>
      </dialog>
    </section>
  );
}
