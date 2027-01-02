import Link from "next/link";
import { ArrowLeft, ArrowRight, BadgeCheck, ChevronRight, Clock3, FileText, Inbox,
  History, MessageCircle, MessageSquare, Package, Search } from "lucide-react";
import { webDisplayName } from "@/lib/web-contact";
import { lastPaymentActivity, type getAdminOrders } from "@/lib/orders-service";
import { salesChat } from "@/lib/astra-sales-links";
import { formatCurrency } from "@/lib/utils";
import { PaymentTools } from "./payment-tools";
import { incompleteAction, managedAction } from "@/lib/managed-orders";
import { receiptBreakdown } from "@/lib/payment-balance";
import { PaymentBalance, PaymentProofs } from "./payment-balance";
import { ManageButton } from "./manage-button";
import { OlderReviews, ReviewRefresh } from "./review-refresh";
import {paymentEvidence,methodLabels,type MethodKey} from "@/lib/payment-evidence";
import { ordersHref, statusLabels, type OrdersFilter } from "./filters";
import s from "./orders.module.css";

type Results = Awaited<ReturnType<typeof getAdminOrders>>;
type Summary = { label: string; count: number; target: OrdersFilter; icon: typeof Clock3 };
const orderState = {
  PAID: "Pagado", PENDING: "Pendiente", SHIPPED: "Enviado",
  CANCELED: "Cancelado", FAILED: "Fallido", DELIVERED: "Entregado",
};
const date = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
});

export function OrdersPanel({ filter, data, advisor = false }: { advisor?: boolean; filter: OrdersFilter; data: Results }) {
  const { status, proof, method, query, management } = filter;
  const filtered = !!(proof || method || query || management);
  const { stats, orders, pageSize, page, totalResults, totalPages } = data;
  const reviewing = status === "REVIEW";
  const archived = !!filter.incomplete;
  const listHref = (target: OrdersFilter, id?: string) => ordersHref({ incomplete: archived, ...target }, id, advisor);
  const cards: Summary[] = [
    { label: "Todos", count: stats.all, target: { status: "all" }, icon: FileText },
    { label: "Pendientes", count: stats.PENDING, target: { status: "PENDING" }, icon: Clock3 },
    { label: "Pagados", count: stats.PAID, target: { status: "PAID" }, icon: BadgeCheck },
    { label: "Enviados", count: stats.SHIPPED, target: { status: "SHIPPED" }, icon: Package },
  ];
  const start = reviewing ? 1 : (page - 1) * pageSize + 1;
  return (
    <section className={s.panel}>
      {reviewing && <ReviewRefresh count={stats.REVIEW} archived={archived} />}
      <header className={s.header}>
        <div>
          <h1>{archived ? "Pagos no completados" : reviewing ? "Abonos por verificar" : "Pedidos"}</h1>
          <p>{archived ? "Restaura un aviso para volver a verificarlo." : reviewing
            ? "Verifica el ingreso en la cuenta antes de confirmar."
            : "Se excluyen pruebas y simulaciones."}</p>
        </div>
        {!advisor && <nav className={s.headerLinks} aria-label="Ventas y pedidos">
          <Link href={ordersHref({status:"all",view:"history"})}><History size={16}/> Historial de ventas</Link>
          <Link href={ordersHref({status:"REVIEW",view:"sold"})}>Vendido</Link>
          <Link href={ordersHref({ status: reviewing ? "all" : "REVIEW" })}>
            {reviewing ? "Todos los pedidos" : "Abonos por verificar"} <ArrowRight size={15}/>
          </Link>
        </nav>}
      </header>
      {reviewing ? <>
        <nav className={s.queues} aria-label="Estado del aviso">
          <Link href={listHref({status, incomplete:false})} aria-current={!archived ? "page" : undefined}>
            Por verificar <b>{stats.REVIEW}</b>
          </Link>
          <Link href={listHref({status, incomplete:true})} aria-current={archived ? "page" : undefined}>
            No completados <b>{data.incomplete}</b>
          </Link>
          {!advisor && data.unassigned > 0 && <Link href="/admin/mensajes/astra/ventas?periodo=todas&vista=archivos">
            Archivos sin pedido <b>{data.unassigned}</b> <ArrowRight size={14}/>
          </Link>}
        </nav>
        <form className={s.filters} role="search" method="get" action={advisor ? "/asesor/abonos" : "/admin/orders"}
          key={listHref({...filter, page:1})}>
          {!advisor && <input type="hidden" name="status" value="REVIEW"/>}
          {archived && <input type="hidden" name="incomplete" value="1"/>}
          <label className={s.search}>
            <Search size={17} aria-hidden/>
            <input name="q" type="search" aria-label="Pedido, cliente o teléfono" placeholder="Pedido, cliente o teléfono"
              maxLength={100} defaultValue={query}/>
          </label>
          <select name="proof" aria-label="Comprobante" defaultValue={proof ?? ""}>
            <option value="">Con o sin adjunto</option>
            <option value="with">Con adjunto</option>
            <option value="without">Sin adjunto</option>
          </select>
          <select name="method" aria-label="Medio de pago" defaultValue={method ?? ""}>
            <option value="">Todos los medios</option>
            {(Object.keys(methodLabels) as MethodKey[]).map(key =>
              <option key={key} value={key}>{methodLabels[key]}</option>)}
          </select>
          {!advisor && !archived && <select name="management" aria-label="Gestión del envío" defaultValue={management ?? ""}>
            <option value="">Todos los envíos</option>
            <option value="active">Sin gestionar ({stats.REVIEW - data.awaiting})</option>
            <option value="managed">Gestionados ({data.awaiting})</option>
          </select>}
          <button type="submit">Buscar</button>
          {filtered && <Link href={listHref({status})}>Limpiar</Link>}
        </form>
      </> : <>
      <nav className={s.summary} aria-label="Filtrar pedidos">
        {cards.map(({ label, count, target, icon: Icon }) => (
          <Link key={label} href={listHref(target)} scroll={false}
            aria-current={status === target.status ? "page" : undefined}>
            <span><Icon size={19} /></span><strong>{count}</strong>{label}<ChevronRight size={16} />
          </Link>
        ))}
      </nav>
      <nav className={s.more} aria-label="Otros estados">
        {(["DELIVERED", "CANCELED", "FAILED"] as const).map(value =>
          <Link key={value} aria-current={status === value ? "page" : undefined} href={ordersHref({ status: value })} scroll={false}>
            {statusLabels[value]} · {stats[value]}
          </Link>)}
      </nav>
      </>}
      <div id="pedidos" className={s.bar} aria-live="polite">
        <h2>{reviewing ? `${totalResults} ${totalResults === 1 ? "pedido" : "pedidos"}` : statusLabels[status]}</h2>
        {reviewing ? <span>
          {orders.length < totalResults && <Link href={listHref({...filter, page: page + 1})} scroll={false}>
            Ver más ({orders.length} de {totalResults}) · </Link>}
          Última actividad primero
        </span> : <span>{totalResults ? `${start}–${start + orders.length - 1} de ${totalResults}` : "0 pedidos"}</span>}
      </div>
      {orders.length ? (
        <table className={s.orders} data-notices={reviewing}>
          <thead><tr>
            <th>Pedido</th><th>Cliente</th><th>Total del pedido</th>
            <th>{reviewing ? "Archivos recibidos" : "Estado"}</th><th>Acciones</th>
          </tr></thead>
          <tbody>{orders.map(order => {
            const sale = order.astraSale;
            const breakdown = reviewing && sale ? receiptBreakdown(Math.round(Number(order.total) * 100), sale.proofs) : null;
            const evidence=reviewing&&sale?paymentEvidence(sale):null;
            const chat = sale && salesChat(sale, advisor);
            const incomplete = order.reviews.find(r => r.action === incompleteAction);
            const managed = order.reviews.find(r => r.action === managedAction);
            const href = advisor ? chat!.href : listHref({ ...filter, page }, order.id);
            const reported = order.status === "PENDING" && sale?.paymentReportedAt;
            const number = order.orderNumber || order.id.slice(-8);
            const manage = !advisor && !incomplete && sale && order.currencySymbol === "PEN" &&
              (reported || ["PAID", "SHIPPED", "DELIVERED"].includes(order.status)) ?
              <ManageButton number={number} orderId={order.id} undoId={managed?.id} unpaid={order.status === "PENDING"}/> : null;
            return <tr key={order.id}>
              <td className={s.number}>
                <Link href={href}>{number}</Link>
                <small>{date.format((reviewing && sale ? lastPaymentActivity(sale) : null) ?? order.createdAt)}</small>
              </td>
              <td className={s.customer}>
                <strong>{reviewing ? webDisplayName(order.customerName) || order.customerName : order.customerName}</strong>
                <small>{order.customerPhone || chat?.name || "Sin teléfono"}</small>
                {reviewing && managed && <small className={s.managedLabel}>Envío gestionado</small>}
                {incomplete && <small className={s.reasonText}>{incomplete.note} · {date.format(incomplete.createdAt)}</small>}
              </td>
              <td className={s.amount}>
                {reviewing && <small className={s.totalLabel}>Total del pedido</small>}
                <strong>{formatCurrency(Number(order.total), order.currencySymbol === "PEN" ? "S/" : order.currencySymbol)}</strong>
                {breakdown && sale && <PaymentBalance balance={breakdown.balance}
                  quotePending={sale.handoff?.kind === "shipping" && !sale.handoff.closedAt} />}
                {evidence?<><span className={s.method} data-method={evidence.key} title={evidence.detail}>{evidence.label}</span>
                  <small>{evidence.key === "unknown" || evidence.key === "conflict" ? evidence.detail : "Por verificar"}</small></>:
                  <small>{order.status==="PENDING"?(sale?.reportedMethod && "Cliente indica " + sale.reportedMethod)||order.paymentMethod||`${order.itemCount} unid.`:order.paymentMethod||`${order.itemCount} unid.`}</small>}
              </td>
              <td className={s.evidence}>
                {breakdown && sale?.proofs.length ?
                  <PaymentProofs proofs={sale.proofs} entries={breakdown.entries} number={number} /> : reviewing ? <span><MessageSquare size={15} /> Sin adjunto</span> :
                  incomplete ? <Link href={ordersHref({status:"REVIEW",incomplete:true})}>No completado</Link> :
                  reported ? <Link href={href}>Por verificar</Link> :
                  <span data-state={order.status}>{orderState[order.status]}</span>}
              </td>
              <td className={s.actions} data-review={reviewing}>
                <div>
                  {chat && <Link className={s.chat} href={chat.href} aria-label={`Abrir chat de ${chat.name} del pedido ${number}`}>
                    <MessageCircle size={16} />{chat.name === "Web" ? "Chat web" : chat.name}</Link>}
                  {!advisor && <Link className={s.open} href={href} aria-label={`${reviewing ? "Revisar abono" : "Ver pedido"} ${number}`}>
                    {reviewing ? "Revisar" : "Ver pedido"}<ChevronRight size={16} />
                  </Link>}
                  {!reviewing || managed ? manage : sale && <PaymentTools orderId={order.id} number={number} customer={order.customerName}
                    channel={sale.channel} conversationId={sale.conversationId} receiptId={sale.receiptId}
                    proofCount={sale.proofs.length} advisor={advisor} reviewId={incomplete?.id} manage={manage}/>}
                </div>
              </td>
            </tr>;
          })}</tbody>
        </table>
      ) : <div className={s.empty}><Inbox size={28} />
        <h2>{reviewing ? "Sin avisos para este filtro" : "Sin pedidos para este filtro"}</h2>
        <Link href={reviewing ? listHref({ status: "REVIEW", incomplete: archived && filtered }) : ordersHref({status:"all"})}>
          {reviewing ? archived && !filtered ? "Volver a Abonos por verificar" : "Ver todos los avisos" : "Ver todos los pedidos"}
        </Link>
      </div>}
      {reviewing && page < totalPages && <div className={s.pagination}>
        <OlderReviews href={listHref({ ...filter, page: page + 1 })} className={s.secondary} />
      </div>}
      {!reviewing && totalPages > 1 && <nav className={s.pagination} aria-label="Páginas de pedidos">
        {page > 1 && <Link className={s.secondary} href={ordersHref({ ...filter, page: page - 1 }) + "#pedidos"}>
          <ArrowLeft size={16} />Anterior</Link>}
        <span>{page} de {totalPages}</span>
        {page < totalPages && <Link className={s.secondary} href={ordersHref({ ...filter, page: page + 1 }) + "#pedidos"}>
          Siguiente<ArrowRight size={16} /></Link>}
      </nav>}
    </section>
  );
}
