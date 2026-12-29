import Link from "next/link";
import { ArrowLeft, ChevronRight, History, Paperclip } from "lucide-react";
import { proofLink } from "@/lib/astra-sales-links";
import { prisma } from "@/lib/prisma";
import { historyRange, salesHistory } from "@/lib/sales-history";
import { ordersHref, type OrdersFilter } from "./filters";
import s from "./orders.module.css";

const date = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Lima",
});
const state = { PAID: "Pagado", SHIPPED: "Enviado", DELIVERED: "Entregado" };
const money = (currency: string, amount: { toFixed: (digits: number) => string }) =>
  (currency === "PEN" ? "S/" : currency) + " " + amount.toFixed(2);
const all = ordersHref({ status: "all", view: "history" });

export async function SalesHistory({ filter }: { filter: OrdersFilter }) {
  const range = historyRange(filter.from, filter.to);
  const report = "error" in range ? null : await salesHistory(prisma, range, filter.page);
  const href = (page: number, id?: string) => ordersHref({ ...filter, page }, id);
  return <section className={s.panel}>
    <header className={s.header}>
      <div>
        <span className={s.eyebrow}><History size={17}/> Órdenes y pagos</span>
        <h1>Historial de ventas</h1>
        <p>Pagos confirmados, incluidos los pedidos enviados y entregados. Hora de Lima.</p>
      </div>
      <Link className={s.secondary} href={ordersHref({ status: "REVIEW" })}>
        <ArrowLeft size={16}/> Abonos por verificar
      </Link>
    </header>
    <form method="get" action="/admin/orders" className={`${s.period} ${s.dates}`}>
      <input type="hidden" name="view" value="history"/>
      <label>Desde<input type="date" name="from" key={"from-" + filter.from} defaultValue={filter.from}/></label>
      <label>Hasta<input type="date" name="to" key={"to-" + filter.to} defaultValue={filter.to}/></label>
      <button type="submit">Filtrar</button>
      <Link className={s.secondary} href={all}>Todas las fechas</Link>
    </form>
    {!report ? <p className={s.empty} role="alert">{range.error}</p> : <>
      <div className={s.bar}>
        <h2>{report.count} {report.count === 1 ? "venta" : "ventas"}</h2>
        {report.count > 0 && <div className={s.historyTotal}>Total cobrado
          {report.totals.map(t => <strong key={t.currencySymbol}>{money(t.currencySymbol, t.amount)}</strong>)}
        </div>}
      </div>
      {report.rows.length ? <table className={`${s.orders} ${s.history}`} aria-label="Ventas por fecha de pago">
        <thead><tr>
          <th>Pedido y fecha</th><th>Cliente</th><th>Importe y medio</th><th>Comprobantes</th><th>Detalle</th>
        </tr></thead>
        <tbody>{report.rows.map(row => {
          const number = row.orderNumber || row.id.slice(-8);
          const detail = href(report.page, row.id);
          return <tr key={row.id}>
            <td className={s.number}><Link href={detail}>{number}</Link>
              <small>{row.estimated ? "Fecha del pedido" : "Pago"} · {date.format(row.paidAt)}</small>
            </td>
            <td className={s.customer}><strong>{row.customerName}</strong><small>{state[row.status]}</small></td>
            <td className={s.amount}><strong>{money(row.currencySymbol, row.total)}</strong>
              <small>{row.paymentMethod || "Medio sin registrar"}</small>
            </td>
            <td className={s.evidence}>{row.proofs.length ? row.proofs.map((proof, i) =>
              <a key={proof.id} href={proofLink(proof)} target="_blank" rel="noopener noreferrer"
                aria-label={`Ver comprobante ${i + 1} del pedido ${number}`}>
                <Paperclip size={15}/> Ver {proof.kind === "PDF" ? "PDF" : "imagen"}{row.proofs.length > 1 && " " + (i + 1)}
              </a>) : <small>Sin adjunto</small>}
            </td>
            <td className={s.actions}><div>
              <Link className={s.open} href={detail}>Ver pedido <ChevronRight size={16}/></Link>
            </div></td>
          </tr>;
        })}</tbody>
      </table> : <div className={s.empty}>No hay ventas cobradas para estas fechas.</div>}
      {report.pages > 1 && <nav className={s.pagination} aria-label="Páginas del historial">
        {report.page > 1 && <Link className={s.secondary} href={href(report.page - 1)}>Anterior</Link>}
        <span>{report.page} de {report.pages}</span>
        {report.page < report.pages && <Link className={s.secondary} href={href(report.page + 1)}>Siguiente</Link>}
      </nav>}
    </>}
  </section>;
}
