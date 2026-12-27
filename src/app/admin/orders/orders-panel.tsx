import Link from "next/link";
import { ArrowLeft, ArrowRight, BadgeCheck, ChevronRight, Clock3, FileText, Inbox,
  MessageCircle, MessageSquare, Package, Paperclip, ReceiptText } from "lucide-react";
import type { getAdminOrders } from "@/lib/orders-service";
import { proofLink, salesChat } from "@/lib/astra-sales-links";
import { formatCurrency } from "@/lib/utils";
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

export function OrdersPanel({ filter, data }: { filter: OrdersFilter; data: Results }) {
  const { status, proof } = filter;
  const { stats, orders, pageSize, page, totalResults, totalPages } = data;
  const reviewing = status === "REVIEW";
  const cards: Summary[] = reviewing ? [
    { label: "Por verificar", count: stats.REVIEW, target: { status }, icon: Clock3 },
    { label: "Con adjunto", count: stats.withProof, target: { status, proof: "with" }, icon: Paperclip },
    { label: "Solo aviso", count: stats.REVIEW - stats.withProof, target: { status, proof: "without" }, icon: MessageSquare },
  ] : [
    { label: "Todos", count: stats.all, target: { status: "all" }, icon: FileText },
    { label: "Pendientes", count: stats.PENDING, target: { status: "PENDING" }, icon: Clock3 },
    { label: "Pagados", count: stats.PAID, target: { status: "PAID" }, icon: BadgeCheck },
    { label: "Enviados", count: stats.SHIPPED, target: { status: "SHIPPED" }, icon: Package },
  ];
  const label = proof === "with" ? "Con adjunto" : proof === "without" ? "Solo aviso" : reviewing ? "Todos los avisos" : statusLabels[status];
  const start = reviewing ? 1 : (page - 1) * pageSize + 1;
  return (
    <section className={s.panel}>
      {reviewing && <ReviewRefresh count={stats.REVIEW} />}
      <header className={s.header}>
        <div>
          <span className={s.eyebrow}><ReceiptText size={16} /> Órdenes y pagos</span>
          <h1>{reviewing ? "Abonos por verificar" : "Pedidos"}</h1>
          <p>{reviewing
            ? "Comprueba el ingreso en la cuenta de la tienda antes de confirmar un abono."
            : "Los abonos por verificar están incluidos en pendientes. Se excluyen pruebas y simulaciones."}</p>
        </div>
        <div className={s.headerLinks}>
        <Link className={s.sold} href={ordersHref({status:"REVIEW",view:"sold"})}>
          <BadgeCheck size={18}/> Vendido
        </Link>
        <Link href={ordersHref({ status: reviewing ? "all" : "REVIEW" })} className={s.secondary}>
          {reviewing ? "Todos los pedidos" : "Abonos por verificar"}
          <b>{reviewing ? stats.all : stats.REVIEW}</b><ArrowRight size={16} />
        </Link>
        </div>
      </header>
      {reviewing && data.awaiting>0 && <Link className={s.awaiting} href={ordersHref({status:"REVIEW",view:"unverified"})}>
        <Clock3 size={16}/> Gestionados con pago por verificar · {data.awaiting}<ChevronRight size={16}/>
      </Link>}

      <nav className={s.summary} aria-label="Filtrar pedidos" data-review={reviewing}>
        {cards.map(({ label, count, target, icon: Icon }) => (
          <Link key={label} href={ordersHref(target)} scroll={false}
            aria-current={status === target.status && proof === target.proof ? "page" : undefined}>
            <span><Icon size={19} /></span><strong>{count}</strong>{label}<ChevronRight size={16} />
          </Link>
        ))}
      </nav>
      {!reviewing && <nav className={s.more} aria-label="Otros estados">
        {(["DELIVERED", "CANCELED", "FAILED"] as const).map(value =>
          <Link key={value} aria-current={status === value ? "page" : undefined} href={ordersHref({ status: value })} scroll={false}>
            {statusLabels[value]} · {stats[value]}
          </Link>)}
      </nav>}

      {reviewing&&<nav className={s.methods} aria-label="Filtrar por medio de pago">
        <Link href={ordersHref({status,proof})} aria-current={!filter.method?"page":undefined} scroll={false}>Todos los medios</Link>
        {(Object.keys(methodLabels) as MethodKey[]).map(key=>
          <Link key={key} href={ordersHref({status,proof,method:key})} scroll={false} aria-current={filter.method===key?"page":undefined}>
            {methodLabels[key]} · {data.byMethod[key]??0}
          </Link>)}
      </nav>}
      {reviewing&&data.unassigned>0&&<div>
        <Link className={s.secondary} href="/admin/mensajes/astra/ventas?periodo=todas#archivos">
          Archivos sin pedido en los últimos 30 días · {data.unassigned} <ArrowRight size={16} />
        </Link>
      </div>}
      <div id="pedidos" className={s.bar} aria-live="polite">
        <h2>{label}</h2>
        <span>{reviewing && totalResults > 1 && "Más recientes primero · "}
          {totalResults ? `${start}–${start + orders.length - 1} de ${totalResults}` : "0 pedidos"}</span>
      </div>
      {orders.length ? (
        <table className={s.orders}>
          <thead><tr>
            <th>Pedido</th><th>Cliente</th><th>Total del pedido</th>
            <th>{reviewing ? "Comprobante" : "Estado"}</th><th>Acciones</th>
          </tr></thead>
          <tbody>{orders.map(order => {
            const sale = order.astraSale;
            const evidence=reviewing&&sale?paymentEvidence(sale):null;
            const chat = sale && salesChat(sale);
            const href = ordersHref({ ...filter, page }, order.id);
            const reported = order.status === "PENDING" && sale?.paymentReportedAt;
            const number = order.orderNumber || order.id.slice(-8);
            return <tr key={order.id}>
              <td className={s.number}>
                <Link href={href}>{number}</Link>
                <small>{date.format(reviewing && reported ? reported : order.createdAt)}</small>
              </td>
              <td className={s.customer}>
                <strong>{order.customerName}</strong>
                <small>{order.customerPhone || chat?.name || "Sin teléfono"}</small>
              </td>
              <td className={s.amount}>
                <strong>{formatCurrency(Number(order.total), order.currencySymbol === "PEN" ? "S/" : order.currencySymbol)}</strong>
                {evidence?<><span className={s.method} data-method={evidence.key}>{evidence.label}</span>
                  <small>{evidence.detail}</small></>:
                  <small>{order.status==="PENDING"?sale?.reportedMethod||order.paymentMethod||`${order.itemCount} unid.`:order.paymentMethod||`${order.itemCount} unid.`}</small>}
              </td>
              <td className={s.evidence}>
                {reviewing && sale?.proofs.length ? sale.proofs.map((attachment, i) =>
                  <a key={attachment.id} href={proofLink(attachment)} target="_blank" rel="noopener noreferrer">
                    <Paperclip size={15} /> Ver {attachment.kind === "PDF" ? "PDF" : "imagen"}{sale.proofs.length > 1 ? " " + (i + 1) : ""}{attachment.detectedMethod&&" · "+attachment.detectedMethod}
                  </a>) : reviewing ? <span><MessageSquare size={15} /> Solo aviso</span> :
                  reported ? <Link href={href}>Por verificar</Link> :
                  <span data-state={order.status}>{orderState[order.status]}</span>}
              </td>
              <td className={s.actions}>
                <div>
                  {chat && <Link className={s.chat} href={chat.href} aria-label={`Abrir chat de ${chat.name} del pedido ${number}`}>
                    <MessageCircle size={16} />{chat.name === "Web" ? "Chat web" : chat.name}</Link>}
                  <Link className={s.open} href={href} aria-label={`${reviewing ? "Revisar abono" : "Ver pedido"} ${number}`}>
                    {reviewing ? "Revisar" : "Ver pedido"}<ChevronRight size={16} />
                  </Link>
                  {sale && order.currencySymbol==="PEN" && (reported || ["PAID","SHIPPED","DELIVERED"].includes(order.status)) &&
                    <ManageButton number={number} orderId={order.id} undoId={order.reviews[0]?.id} unpaid={order.status==="PENDING"}/>}
                </div>
              </td>
            </tr>;
          })}</tbody>
        </table>
      ) : <div className={s.empty}><Inbox size={28} />
        <h2>{reviewing ? "Sin avisos para este filtro" : "Sin pedidos para este filtro"}</h2>
        <Link href={ordersHref({ status: reviewing && proof ? "REVIEW" : "all" })}>
          {reviewing && proof ? "Ver todos los avisos" : "Ver todos los pedidos"}
        </Link>
      </div>}
      {reviewing && page < totalPages && <div className={s.pagination}>
        <OlderReviews href={ordersHref({ ...filter, page: page + 1 })} className={s.secondary} />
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
