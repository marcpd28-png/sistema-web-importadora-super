import Link from "next/link";
import { ArrowLeft, ArrowRight, BadgeCheck, Inbox, Search } from "lucide-react";
import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { attributionLabels, salesReport } from "@/lib/astra-sales-report";
import { creditConfig } from "@/lib/astra-credit";
import { salesChat } from "@/lib/astra-sales-links";
import { FilterToggle } from "./filter-toggle";
import { SalesRefresh } from "./refresh";
import { SalesAttention } from "./sales-attention";
import { currency, Proof, SaleRow } from "./sale-row";
import o from "@/app/admin/orders/orders.module.css";
import s from "./sales.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Canal de ventas" };
const periods = { hoy: "Hoy", "7": "7 días", "30": "30 días", todas: "Desde el inicio" };
const channels = { WEB: "Web", MESSENGER: "Messenger", WHATSAPP: "WhatsApp" };
const groups = { paid: "Ventas cobradas", review: "Abonos por verificar", pending: "Pendientes", "": "Todos", ...attributionLabels };
type Params = { periodo?: string; grupo?: string; pagina?: string; canal?: string; archivos?: string; q?: string; vista?: string };

export default async function Sales({ searchParams }: { searchParams: Promise<Params> }) {
  await requireMessagingOwner();
  const q = await searchParams;
  const period = typeof q.periodo === "string" && Object.hasOwn(periods, q.periodo) ? q.periodo : "todas";
  const group = typeof q.grupo === "string" && Object.hasOwn(groups, q.grupo) ? q.grupo as keyof typeof groups : "paid";
  const channel = typeof q.canal === "string" && Object.hasOwn(channels, q.canal) ? q.canal : "";
  const query = typeof q.q === "string" ? q.q.trim().slice(0, 100) : "";
  const result = await salesReport(prisma, period, Number(q.pagina ?? 1), group, new Date(), channel, Number(q.archivos ?? 1), query);
  const view = q.vista === "archivos" || q.vista === "informes" ? q.vista : "";
  const receivers = view === "informes" ? creditConfig() : null;
  const href = (which: string, page = 1, filePage = 1) => "?" + new URLSearchParams({
    periodo: period, canal: channel, grupo: which, pagina: String(page), archivos: String(filePage), ...(query && { q: query }),
  });
  const filesHref = (page: number) => href(group, result.current, page) + "&vista=archivos#archivos";
  const counts = { paid: result.closed, review: result.reviews, pending: result.waiting };
  const paidView = group === "paid" || Object.hasOwn(attributionLabels, group);
  const filtered = !!(channel || period !== "todas" || (view !== "archivos" && (query || Object.hasOwn(attributionLabels, group))));
  const amount = result.stats.find(item => item.key === group)?.amount ?? result.amount;
  return (
    <section className={o.panel + " " + s.board} aria-label="Canal de ventas">
      <SalesRefresh />
      <header className={o.header + " " + s.head}>
        <div>
          <h1>Canal de ventas</h1>
          <p>Comparte el pedido cobrado, la cotización y el comprobante por WhatsApp.</p>
        </div>
        <nav className={o.headerLinks} aria-label="Ventas y pedidos">
          <a href="/admin/mensajes/astra/ventas/automatico">WhatsApp automático</a>
          <Link href="/admin/mensajes/astra">Astra</Link>
          <Link href="/admin/orders">Pedidos y pagos</Link>
          <Link href="/admin/orders?status=REVIEW">Abonos por verificar <ArrowRight size={15} /></Link>
        </nav>
      </header>
      <nav className={o.queues + " " + s.tabs} aria-label="Vistas del canal de ventas">
        {(["paid", "review", "pending", ""] as const).map(key =>
          <Link key={key} href={href(key)} aria-current={!view && (key === "paid" ? paidView : group === key) ? "page" : undefined}>
            {groups[key]}{key && <b>{counts[key]}</b>}
          </Link>)}
        {(result.fileCount > 0 || view === "archivos") &&
          <Link className={s.fileTab} href={href(group, result.current, result.currentFilePage) + "&vista=archivos"} aria-current={view === "archivos" ? "page" : undefined}>
            Archivos sin pedido <b>{result.fileCount}</b>
          </Link>}
        <Link href={href(group, result.current) + "&vista=informes"} aria-current={view === "informes" ? "page" : undefined}>
          Informes
        </Link>
      </nav>
      <FilterToggle key={href(group)} active={filtered} />
      <form id="ventas-filtros" className={o.filters} role="search" data-clarity-mask="true" method="get" key={"search-" + href(group)}>
        <input type="hidden" name="grupo" value={group} />
        {view && <input type="hidden" name="vista" value={view} />}
        {view === "archivos" ? <input type="hidden" name="q" value={query} /> : <label className={o.search}>
          <Search size={17} aria-hidden />
          <input type="search" name="q" placeholder="Pedido, cliente o teléfono" aria-label="Pedido, cliente o teléfono"
            maxLength={100} defaultValue={query} />
        </label>}
        <select name="canal" defaultValue={channel} aria-label="Canal">
          <option value="">Todos los canales</option>
          {Object.entries(channels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select name="periodo" defaultValue={period} aria-label="Periodo">
          {["hoy","7","30","todas"].map(key => <option key={key} value={key}>{periods[key as keyof typeof periods]}</option>)}
        </select>
        <button type="submit">Buscar</button>
        {filtered &&
          <Link href={"?grupo=" + (paidView ? "paid" : group) + (view ? "&vista=" + view : "")}>Limpiar</Link>}
      </form>
      {view && <Link className={o.secondary + " " + s.back} href={href(group, result.current)}>
        <ArrowLeft size={15} aria-hidden /> Volver a pedidos
      </Link>}
      {view === "archivos" ? (
        <section id="archivos" className={s.files}>
          <h2>Archivos sin pedido · {result.fileCount}</h2>
          {result.fileCount === 0 ? <p>Sin archivos pendientes para este canal y periodo.</p> :
            <p>Por canal y periodo. Pide el número de pedido en el chat antes de asociar el pago.</p>}
          {result.fileCount > 0 && <div className={s.fileList} data-clarity-mask="true">
            {result.unattached.map((p,i) => <div key={p.id}>
              <Proof proof={p} index={i} />
              <Link href={salesChat(p).href}>Chat · {salesChat(p).name} <ArrowRight size={15} /></Link>
            </div>)}
          </div>}
          {result.filePages > 1 && <nav className={o.pagination} aria-label="Páginas de archivos sin pedido">
            {result.currentFilePage > 1 && <Link className={o.secondary} href={filesHref(result.currentFilePage-1)}>Anterior</Link>}
            <span>{result.currentFilePage} de {result.filePages}</span>
            {result.currentFilePage < result.filePages && <Link className={o.secondary} href={filesHref(result.currentFilePage+1)}>Siguiente</Link>}
          </nav>}
        </section>
      ) : view === "informes" ? (
        <div className={s.extras}>
          <SalesAttention channel={channel} />
          <details className={s.fold}>
            <summary>Origen de las ventas <span>{result.closed} cobradas</span></summary>
            <nav aria-label="Origen de la venta" className={s.stats}>
              {result.stats.map(row => <Link key={row.key} href={href(row.key) + "#pedidos"}
                aria-current={group === row.key ? "page" : undefined}>
                {row.label} · {row.count}<strong>{currency.format(row.amount)}</strong>
              </Link>)}
            </nav>
            <p>Superbot sin intervención humana exige una oferta previa, confirmación bancaria automática y ninguna intervención del equipo.</p>
          </details>
          <details className={s.fold}>
            <summary>Confirmación de abonos</summary>
            <p>Los cierres se cuentan por fecha de confirmación en Lima. Se excluyen las pruebas y los pedidos cancelados.</p>
            <p>{(["YAPE","PLIN","TRANSFERENCIA"] as const).map((method,i) =>
              ["Yape","Plin","Transferencias"][i] + (receivers?.some(r => !r.method || r.method === method)
                ? " con receptor configurado" : " con revisión manual")).join(" · ")}</p>
            <p>{receivers ? "Solo se cierra automáticamente si el abono verificado coincide con el número y el total del pedido."
              : "Sin conexión automática a la cuenta receptora. Verifica el movimiento en la app y regístralo en Pedidos y pagos."}
              {" "}Una captura o un mensaje por sí solos no confirman el pago.</p>
          </details>
        </div>
      ) : <>
        <div className={o.bar + " " + s.bar} id="pedidos" aria-live="polite">
          <div>
            <h2>{group ? groups[group] : "Todos los pedidos"} · {result.total}</h2>
            <span>{paidView ? "Últimos pagos primero · Hora de Lima" :
              group === "review" ? "Verifica el ingreso en la cuenta antes de confirmar." :
              group === "pending" ? "De " + result.received + " pedidos nuevos en el periodo" : "Últimos pedidos primero"}</span>
          </div>
          {paidView && <strong className={s.total}><BadgeCheck size={20} aria-hidden />{currency.format(amount)}</strong>}
        </div>
        {result.rows.length ? (
          <table className={o.orders} data-notices="true" aria-label={groups[group]}>
            <thead><tr>
              <th>Pedido</th><th>Cliente</th><th>Total del pedido</th><th>Comprobantes</th><th>Acciones</th>
            </tr></thead>
            <tbody>{result.rows.map(row => <SaleRow key={row.id} row={row} checkouts={result.checkouts} />)}</tbody>
          </table>
        ) : <div className={o.empty}>
          <Inbox size={32} aria-hidden />
          <p>Sin pedidos para esta selección.</p>
          <Link href="?grupo=">Ver todos los pedidos</Link>
        </div>}
        {result.pages > 1 && <nav className={o.pagination} aria-label="Páginas de pedidos">
          {result.current > 1 && <Link className={o.secondary} href={href(group, result.current - 1) + "#pedidos"}>Anterior</Link>}
          <span>{result.current} de {result.pages}</span>
          {result.current < result.pages && <Link className={o.secondary} href={href(group, result.current + 1) + "#pedidos"}>Siguiente</Link>}
        </nav>}
      </>}
    </section>
  );
}
